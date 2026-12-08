import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AppointmentStatus, Prisma, Role, VisitStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { RecordVitalsDto, UpdateVisitDto } from './visits.dto';

const AMENDABLE_FIELDS = ['chiefComplaint', 'notes', 'diagnosis', 'treatmentPlan', 'internalNotes'] as const;

const visitInclude = {
  patient: {
    include: {
      healthItems: {
        where: { isActive: true },
        include: { verifiedBy: { select: { firstName: true, lastName: true } } },
      },
    },
  },
  doctor: { include: { user: { select: { firstName: true, lastName: true } } } },
  appointment: { select: { id: true, referenceNo: true, startAt: true, reason: true, type: true, queueNumber: true, status: true } },
  vitals: { orderBy: { recordedAt: 'asc' }, include: { recordedBy: { select: { firstName: true, lastName: true, role: true } } } },
  amendments: { orderBy: { createdAt: 'asc' }, include: { author: { select: { firstName: true, lastName: true } } } },
  prescriptions: { orderBy: { issuedAt: 'desc' }, include: { items: true } },
  labOrders: { orderBy: { createdAt: 'desc' }, include: { labTest: { select: { id: true, code: true, name: true } }, values: true } },
} satisfies Prisma.VisitInclude;

@Injectable()
export class VisitsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  /** Opens (or returns) the consultation record for a checked-in appointment. */
  async startFromAppointment(appointmentId: string, actor: AuthUser) {
    const appt = await this.prisma.appointment.findUnique({ where: { id: appointmentId }, include: { visit: true } });
    if (!appt) throw new NotFoundException('Appointment not found');
    if (actor.role === Role.DOCTOR && appt.doctorId !== actor.doctorId) {
      throw new ForbiddenException('This patient is in another doctor’s queue');
    }
    if (appt.visit) return this.get(appt.visit.id, actor);
    if (appt.status !== AppointmentStatus.CHECKED_IN) {
      throw new BadRequestException('Check the patient in before starting the consultation');
    }
    const visit = await this.prisma.visit.create({
      data: {
        appointmentId: appt.id,
        patientId: appt.patientId,
        doctorId: appt.doctorId,
        chiefComplaint: appt.reason,
        createdById: actor.userId,
      },
    });
    await this.audit.log({ userId: actor.userId, action: 'CREATE', entity: 'Visit', entityId: visit.id, patientId: appt.patientId });
    return this.get(visit.id, actor);
  }

  async get(id: string, actor: AuthUser) {
    const visit = await this.prisma.visit.findUnique({ where: { id }, include: visitInclude });
    if (!visit) throw new NotFoundException('Visit not found');
    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'Visit', entityId: id, patientId: visit.patientId });
    if (actor.role === Role.NURSE) {
      const { internalNotes: _hidden, ...rest } = visit;
      return rest;
    }
    return visit;
  }

  /** Doctors write notes, diagnosis, and plan (FR-5.2). After finalizing, every change is an amendment (FR-5.4). */
  async update(id: string, dto: UpdateVisitDto, actor: AuthUser) {
    const visit = await this.prisma.visit.findUnique({ where: { id } });
    if (!visit) throw new NotFoundException('Visit not found');

    if (actor.role === Role.NURSE) {
      const keys = Object.keys(dto).filter((k) => (dto as any)[k] !== undefined);
      if (keys.some((k) => k !== 'chiefComplaint') || visit.status !== VisitStatus.OPEN) {
        throw new ForbiddenException('Nurses can only record the chief complaint on an open visit');
      }
    } else if (visit.doctorId !== actor.doctorId) {
      throw new ForbiddenException('Only the attending doctor can edit this consultation');
    }

    const changes: Record<string, string | null> = {};
    for (const field of AMENDABLE_FIELDS) {
      if (dto[field] === undefined) continue;
      const next = dto[field]?.trim() || null;
      if (next !== (visit[field] ?? null)) changes[field] = next;
    }
    if (!Object.keys(changes).length) return this.get(id, actor);

    if (visit.status === VisitStatus.FINALIZED) {
      const reason = dto.amendmentReason?.trim();
      if (!reason) throw new BadRequestException('Give a reason for amending a finalized record');
      await this.prisma.$transaction([
        ...Object.entries(changes).map(([field, newValue]) =>
          this.prisma.visitAmendment.create({
            data: { visitId: id, field, previousValue: (visit as any)[field] ?? null, newValue, reason, authorId: actor.userId },
          }),
        ),
        this.prisma.visit.update({ where: { id }, data: changes }),
      ]);
      await this.audit.log({
        userId: actor.userId,
        action: 'AMEND',
        entity: 'Visit',
        entityId: id,
        patientId: visit.patientId,
        details: { fields: Object.keys(changes), reason },
      });
    } else {
      await this.prisma.visit.update({ where: { id }, data: changes });
      await this.audit.log({
        userId: actor.userId,
        action: 'UPDATE',
        entity: 'Visit',
        entityId: id,
        patientId: visit.patientId,
        details: { fields: Object.keys(changes) },
      });
    }
    return this.get(id, actor);
  }

  /** Nurses record vital signs per visit (FR-5.1). BMI is calculated from weight and height. */
  async recordVitals(id: string, dto: RecordVitalsDto, actor: AuthUser) {
    const visit = await this.prisma.visit.findUnique({ where: { id } });
    if (!visit) throw new NotFoundException('Visit not found');
    if (visit.status !== VisitStatus.OPEN) throw new BadRequestException('This visit is already finalized');
    if (Object.values(dto).every((v) => v === undefined || v === '')) throw new BadRequestException('Enter at least one vital sign');

    const bmi = dto.weightKg && dto.heightCm ? Math.round((dto.weightKg / (dto.heightCm / 100) ** 2) * 10) / 10 : null;
    const vitals = await this.prisma.vitals.create({ data: { ...dto, bmi, visitId: id, recordedById: actor.userId } });
    await this.audit.log({ userId: actor.userId, action: 'CREATE', entity: 'Vitals', entityId: vitals.id, patientId: visit.patientId });
    return vitals;
  }

  /** Completes the consultation; the appointment becomes Completed (UC-4). */
  async finalize(id: string, actor: AuthUser) {
    const visit = await this.prisma.visit.findUnique({ where: { id } });
    if (!visit) throw new NotFoundException('Visit not found');
    if (visit.doctorId !== actor.doctorId) throw new ForbiddenException('Only the attending doctor can finalize this visit');
    if (visit.status === VisitStatus.FINALIZED) throw new BadRequestException('This visit is already finalized');
    if (!visit.diagnosis?.trim()) throw new BadRequestException('Record a diagnosis before completing the visit');

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.visit.update({ where: { id }, data: { status: VisitStatus.FINALIZED, finalizedAt: now } }),
      ...(visit.appointmentId
        ? [
            this.prisma.appointment.update({
              where: { id: visit.appointmentId },
              data: { status: AppointmentStatus.COMPLETED, completedAt: now },
            }),
          ]
        : []),
    ]);
    await this.audit.log({ userId: actor.userId, action: 'FINALIZE', entity: 'Visit', entityId: id, patientId: visit.patientId });
    return this.get(id, actor);
  }
}
