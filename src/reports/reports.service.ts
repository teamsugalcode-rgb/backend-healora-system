import { BadRequestException, Injectable } from '@nestjs/common';
import { AppointmentStatus, LabOrderStatus, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { addDays, clinicDateString, clinicDayRange, isValidDateString } from '../common/time';

const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

/** Daily appointments, no-show rate, patient volume, lab turnaround, and revenue (FR-10.3). */
@Injectable()
export class ReportsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  async summary(fromStr: string | undefined, toStr: string | undefined, actor: AuthUser) {
    const to = toStr ?? clinicDateString();
    const from = fromStr ?? addDays(to, -29);
    if (!isValidDateString(from) || !isValidDateString(to) || from > to) throw new BadRequestException('Invalid date range');
    if (addDays(from, 366) < to) throw new BadRequestException('The range can be at most one year');
    const start = clinicDayRange(from).start;
    const end = clinicDayRange(to).end;

    const [appointments, newPatients, labOrders, doctors] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { startAt: { gte: start, lt: end } },
        select: {
          startAt: true,
          status: true,
          patientId: true,
          doctorId: true,
          source: true,
          doctor: { select: { consultationFee: true } },
        },
      }),
      this.prisma.patient.count({ where: { createdAt: { gte: start, lt: end } } }),
      this.prisma.labOrder.findMany({
        where: { status: LabOrderStatus.RELEASED, releasedAt: { gte: start, lt: end } },
        select: { createdAt: true, releasedAt: true, labTest: { select: { name: true } } },
      }),
      this.prisma.doctor.findMany({ select: { id: true, specialty: true, user: { select: { firstName: true, lastName: true } } } }),
    ]);

    // Daily appointments
    const days: Record<string, Record<string, number>> = {};
    for (let d = from; d <= to; d = addDays(d, 1)) days[d] = { total: 0 };
    for (const a of appointments) {
      const day = days[clinicDateString(a.startAt)];
      if (!day) continue;
      day.total++;
      day[a.status] = (day[a.status] ?? 0) + 1;
    }

    const count = (s: AppointmentStatus) => appointments.filter((a) => a.status === s).length;
    const completed = count(AppointmentStatus.COMPLETED);
    const noShows = count(AppointmentStatus.NO_SHOW);
    const attendedOrMissed = completed + noShows;

    const turnaroundHours = labOrders.map((o) => (o.releasedAt!.getTime() - o.createdAt.getTime()) / 3_600_000);
    const byTest = new Map<string, number[]>();
    labOrders.forEach((o, i) => byTest.set(o.labTest.name, [...(byTest.get(o.labTest.name) ?? []), turnaroundHours[i]]));
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

    const revenue = appointments
      .filter((a) => a.status === AppointmentStatus.COMPLETED)
      .reduce((sum, a) => sum + Number(a.doctor.consultationFee ?? 0), 0);

    const byDoctor = doctors
      .map((d) => {
        const mine = appointments.filter((a) => a.doctorId === d.id);
        return {
          doctorId: d.id,
          name: `Dr. ${d.user.firstName} ${d.user.lastName}`,
          specialty: d.specialty,
          total: mine.length,
          completed: mine.filter((a) => a.status === AppointmentStatus.COMPLETED).length,
          noShows: mine.filter((a) => a.status === AppointmentStatus.NO_SHOW).length,
          cancelled: mine.filter((a) => a.status === AppointmentStatus.CANCELLED).length,
        };
      })
      .filter((d) => d.total > 0);

    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'Report', details: { from, to } });

    return {
      from,
      to,
      totals: {
        appointments: appointments.length,
        completed,
        cancelled: count(AppointmentStatus.CANCELLED),
        noShows,
        noShowRate: attendedOrMissed ? round((noShows / attendedOrMissed) * 100) : 0,
        uniquePatientsSeen: new Set(appointments.filter((a) => a.status === AppointmentStatus.COMPLETED).map((a) => a.patientId)).size,
        newPatients,
        walkIns: appointments.filter((a) => a.source === 'WALK_IN').length,
        labResultsReleased: labOrders.length,
        avgLabTurnaroundHours: round(avg(turnaroundHours)),
        consultationRevenue: round(revenue, 2),
      },
      daily: Object.entries(days).map(([date, counts]) => ({ date, ...counts })),
      labTurnaround: [...byTest.entries()]
        .map(([test, hours]) => ({ test, count: hours.length, avgHours: round(avg(hours)) }))
        .sort((a, b) => b.count - a.count),
      byDoctor,
    };
  }

  /** Role-specific dashboard counters. */
  async dashboard(actor: AuthUser) {
    const today = clinicDateString();
    const { start, end } = clinicDayRange(today);
    const todayRange = { gte: start, lt: end };

    switch (actor.role) {
      case Role.PATIENT: {
        const patientId = actor.patientId ?? '__none__';
        const [nextAppointment, activePrescriptions, newResults, unread] = await Promise.all([
          this.prisma.appointment.findFirst({
            where: {
              patientId,
              startAt: { gte: new Date() },
              status: { in: [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED, AppointmentStatus.CHECKED_IN] },
            },
            orderBy: { startAt: 'asc' },
            include: { doctor: { select: { specialty: true, user: { select: { firstName: true, lastName: true } } } } },
          }),
          this.prisma.prescription.count({ where: { patientId, status: 'ACTIVE' } }),
          this.prisma.labOrder.count({
            where: { patientId, status: LabOrderStatus.RELEASED, releasedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
          }),
          this.prisma.notification.count({ where: { userId: actor.userId, channel: 'IN_APP', readAt: null } }),
        ]);
        return { role: actor.role, nextAppointment, activePrescriptions, newResults, unreadNotifications: unread };
      }
      case Role.DOCTOR: {
        const doctorId = actor.doctorId ?? '__none__';
        const [todayTotal, waiting, completedToday, toReview] = await Promise.all([
          this.prisma.appointment.count({ where: { doctorId, startAt: todayRange, status: { notIn: [AppointmentStatus.CANCELLED] } } }),
          this.prisma.appointment.count({ where: { doctorId, startAt: todayRange, status: AppointmentStatus.CHECKED_IN } }),
          this.prisma.appointment.count({ where: { doctorId, startAt: todayRange, status: AppointmentStatus.COMPLETED } }),
          this.prisma.labOrder.count({ where: { doctorId, status: LabOrderStatus.RESULTED } }),
        ]);
        return { role: actor.role, todayTotal, waiting, completedToday, resultsToReview: toReview };
      }
      case Role.RECEPTIONIST:
      case Role.NURSE: {
        const [todayTotal, pending, checkedIn, completedToday] = await Promise.all([
          this.prisma.appointment.count({ where: { startAt: todayRange, status: { notIn: [AppointmentStatus.CANCELLED] } } }),
          this.prisma.appointment.count({ where: { status: AppointmentStatus.PENDING, startAt: { gte: new Date() } } }),
          this.prisma.appointment.count({ where: { startAt: todayRange, status: AppointmentStatus.CHECKED_IN } }),
          this.prisma.appointment.count({ where: { startAt: todayRange, status: AppointmentStatus.COMPLETED } }),
        ]);
        return { role: actor.role, todayTotal, pendingApproval: pending, checkedIn, completedToday };
      }
      case Role.LAB_STAFF: {
        const grouped = await this.prisma.labOrder.groupBy({
          by: ['status'],
          _count: { _all: true },
          where: { status: { in: [LabOrderStatus.ORDERED, LabOrderStatus.SPECIMEN_COLLECTED, LabOrderStatus.IN_PROGRESS, LabOrderStatus.RESULTED] } },
        });
        const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
        return { role: actor.role, ...counts };
      }
      default: {
        const [users, patients, todayAppointments, openPrivacy] = await Promise.all([
          this.prisma.user.groupBy({ by: ['role'], _count: { _all: true }, where: { status: { not: 'INACTIVE' } } }),
          this.prisma.patient.count({ where: { isActive: true } }),
          this.prisma.appointment.count({ where: { startAt: todayRange, status: { not: AppointmentStatus.CANCELLED } } }),
          this.prisma.privacyRequest.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
        ]);
        return {
          role: actor.role,
          usersByRole: Object.fromEntries(users.map((u) => [u.role, u._count._all])),
          patients,
          todayAppointments,
          openPrivacyRequests: openPrivacy,
        };
      }
    }
  }
}
