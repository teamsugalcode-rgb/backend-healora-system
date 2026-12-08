import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AppointmentStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser } from '../common/decorators';
import { clinicDateString, clinicDayRange, dateOnly, minutesOf } from '../common/time';
import { BlockDateDto, DoctorQuery, UpdateMyDoctorProfileDto, UpdateScheduleDto } from './doctors.dto';

const publicDoctorSelect = {
  id: true,
  specialty: true,
  bio: true,
  consultationFee: true,
  licenseNumber: true,
  user: { select: { firstName: true, lastName: true } },
  schedules: { where: { isActive: true }, select: { dayOfWeek: true, startTime: true, endTime: true } },
} satisfies Prisma.DoctorSelect;

@Injectable()
export class DoctorsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}

  /** Browse doctors by name, specialty, and availability (FR-3.1). */
  list(query: DoctorQuery) {
    const term = query.search?.trim();
    return this.prisma.doctor.findMany({
      where: {
        isActive: true,
        specialty: query.specialty ? { equals: query.specialty, mode: 'insensitive' } : undefined,
        ...(term
          ? {
              OR: [
                { specialty: { contains: term, mode: 'insensitive' } },
                { user: { firstName: { contains: term, mode: 'insensitive' } } },
                { user: { lastName: { contains: term, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      select: publicDoctorSelect,
      orderBy: [{ specialty: 'asc' }, { user: { lastName: 'asc' } }],
    });
  }

  async specialties() {
    const rows = await this.prisma.doctor.findMany({
      where: { isActive: true },
      distinct: ['specialty'],
      select: { specialty: true },
      orderBy: { specialty: 'asc' },
    });
    return rows.map((r) => r.specialty);
  }

  async get(id: string) {
    const doctor = await this.prisma.doctor.findUnique({ where: { id }, select: publicDoctorSelect });
    if (!doctor) throw new NotFoundException('Doctor not found');
    return doctor;
  }

  async me(actor: AuthUser) {
    if (!actor.doctorId) throw new ForbiddenException('This account has no doctor profile');
    return this.prisma.doctor.findUniqueOrThrow({
      where: { id: actor.doctorId },
      include: { user: { select: { firstName: true, lastName: true, email: true, mobile: true } } },
    });
  }

  async updateMe(dto: UpdateMyDoctorProfileDto, actor: AuthUser) {
    if (!actor.doctorId) throw new ForbiddenException('This account has no doctor profile');
    const doctor = await this.prisma.doctor.update({
      where: { id: actor.doctorId },
      data: { bio: dto.bio, signatureData: dto.signatureData === '' ? null : dto.signatureData },
    });
    await this.audit.log({ userId: actor.userId, action: 'UPDATE', entity: 'Doctor', entityId: doctor.id, details: { fields: Object.keys(dto) } });
    return doctor;
  }

  // ---------------------------------------------------------------
  // Weekly schedule (FR-4.1) and blocked dates (FR-4.2, FR-4.3)
  // ---------------------------------------------------------------

  /** Doctors manage their own schedule; receptionists and admins manage any doctor's. */
  private assertCanManage(doctorId: string, actor: AuthUser) {
    if (actor.role === Role.DOCTOR && actor.doctorId !== doctorId) {
      throw new ForbiddenException('You can only manage your own schedule');
    }
  }

  async schedule(doctorId: string) {
    await this.get(doctorId);
    const [days, blockedDates] = await Promise.all([
      this.prisma.doctorSchedule.findMany({ where: { doctorId }, orderBy: { dayOfWeek: 'asc' } }),
      this.prisma.doctorBlockedDate.findMany({
        where: { doctorId, date: { gte: dateOnly(clinicDateString()) } },
        orderBy: { date: 'asc' },
      }),
    ]);
    return { days, blockedDates };
  }

  async updateSchedule(doctorId: string, dto: UpdateScheduleDto, actor: AuthUser) {
    this.assertCanManage(doctorId, actor);
    await this.get(doctorId);
    const seen = new Set<number>();
    for (const day of dto.days) {
      if (seen.has(day.dayOfWeek)) throw new BadRequestException('Each day of the week can appear only once');
      seen.add(day.dayOfWeek);
      if (minutesOf(day.endTime) - minutesOf(day.startTime) < day.slotMinutes) {
        throw new BadRequestException('End time must be at least one slot after start time');
      }
      if (!!day.breakStart !== !!day.breakEnd) throw new BadRequestException('Give both a break start and end, or neither');
      if (day.breakStart && day.breakEnd && minutesOf(day.breakEnd) <= minutesOf(day.breakStart)) {
        throw new BadRequestException('Break end must be after break start');
      }
    }

    await this.prisma.$transaction(
      dto.days.map((day) =>
        this.prisma.doctorSchedule.upsert({
          where: { doctorId_dayOfWeek: { doctorId, dayOfWeek: day.dayOfWeek } },
          create: { doctorId, ...day, breakStart: day.breakStart || null, breakEnd: day.breakEnd || null },
          update: { ...day, breakStart: day.breakStart || null, breakEnd: day.breakEnd || null },
        }),
      ),
    );
    await this.audit.log({ userId: actor.userId, action: 'UPDATE', entity: 'DoctorSchedule', entityId: doctorId });
    return this.schedule(doctorId);
  }

  async blockDate(doctorId: string, dto: BlockDateDto, actor: AuthUser) {
    this.assertCanManage(doctorId, actor);
    const doctor = await this.prisma.doctor.findUnique({ where: { id: doctorId }, include: { user: true } });
    if (!doctor) throw new NotFoundException('Doctor not found');
    if (dto.date < clinicDateString()) throw new BadRequestException('You cannot block a date in the past');

    const blocked = await this.prisma.doctorBlockedDate.upsert({
      where: { doctorId_date: { doctorId, date: dateOnly(dto.date) } },
      create: { doctorId, date: dateOnly(dto.date), reason: dto.reason?.trim() || null, createdById: actor.userId },
      update: { reason: dto.reason?.trim() || null },
    });

    const { start, end } = clinicDayRange(dto.date);
    const affected = await this.prisma.appointment.findMany({
      where: {
        doctorId,
        startAt: { gte: start, lt: end },
        status: { in: [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED] },
      },
      include: { patient: { select: { id: true, firstName: true, lastName: true, mobile: true } } },
      orderBy: { startAt: 'asc' },
    });

    const doctorName = `Dr. ${doctor.user.lastName}`;
    for (const appt of affected) {
      await this.notifications.notifyPatient(appt.patientId, {
        type: 'APPOINTMENT_NEEDS_RESCHEDULE',
        title: 'Please reschedule your appointment',
        message: `${doctorName} is unavailable on ${dto.date}. Please log in to Healora to choose a new time.`,
        link: '/portal/appointments',
      });
    }
    if (affected.length) {
      await this.notifications.notifyRoles([Role.RECEPTIONIST], {
        type: 'DOCTOR_DATE_BLOCKED',
        title: `${doctorName} blocked ${dto.date}`,
        message: `${affected.length} booked appointment(s) on ${dto.date} need to be rescheduled.`,
        link: `/appointments?date=${dto.date}&doctorId=${doctorId}`,
      });
    }
    await this.audit.log({
      userId: actor.userId,
      action: 'CREATE',
      entity: 'DoctorBlockedDate',
      entityId: blocked.id,
      details: { date: dto.date, affected: affected.length },
    });
    return { blocked, affectedAppointments: affected };
  }

  async unblockDate(doctorId: string, blockId: string, actor: AuthUser) {
    this.assertCanManage(doctorId, actor);
    const block = await this.prisma.doctorBlockedDate.findFirst({ where: { id: blockId, doctorId } });
    if (!block) throw new NotFoundException('Blocked date not found');
    await this.prisma.doctorBlockedDate.delete({ where: { id: blockId } });
    await this.audit.log({ userId: actor.userId, action: 'DELETE', entity: 'DoctorBlockedDate', entityId: blockId });
    return { success: true };
  }
}
