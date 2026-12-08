import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Appointment, AppointmentStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { SchedulingService, slotKey } from '../doctors/scheduling.service';
import { AuthUser } from '../common/decorators';
import { appointmentRef } from '../common/codes';
import { pageResult, paginate } from '../common/pagination';
import { clinicDateString, clinicDayRange, formatClinicDateTime } from '../common/time';
import { AppointmentQuery, CreateAppointmentDto, QueueQuery } from './appointments.dto';

const ACTIVE: AppointmentStatus[] = [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED, AppointmentStatus.CHECKED_IN];

const appointmentInclude = {
  patient: { select: { id: true, patientCode: true, firstName: true, lastName: true, mobile: true, birthDate: true, sex: true } },
  doctor: { select: { id: true, specialty: true, user: { select: { firstName: true, lastName: true } } } },
  visit: { select: { id: true, status: true } },
} satisfies Prisma.AppointmentInclude;

type AppointmentWithRelations = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

@Injectable()
export class AppointmentsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private settings: SettingsService,
    private scheduling: SchedulingService,
  ) {}

  // ---------------------------------------------------------------
  // Booking (FR-3.3 – FR-3.10, FR-4.4, business rules 1, 2, 5)
  // ---------------------------------------------------------------

  async create(dto: CreateAppointmentDto, actor: AuthUser) {
    const isPatient = actor.role === Role.PATIENT;
    const patientId = isPatient ? actor.patientId : dto.patientId;
    if (!patientId) throw new BadRequestException('Choose the patient for this appointment');

    const patient = await this.prisma.patient.findUnique({ where: { id: patientId } });
    if (!patient || !patient.isActive) throw new NotFoundException('Patient not found');

    const startAt = new Date(dto.startAt);
    const endAt = await this.scheduling.validateSlot(dto.doctorId, startAt);
    await this.assertNoPatientOverlap(patientId, startAt, endAt);

    const booking = await this.settings.get('booking');
    let status: AppointmentStatus = booking.autoConfirm ? AppointmentStatus.CONFIRMED : AppointmentStatus.PENDING;
    let requiresPhoneConfirmation = false;
    if (isPatient) {
      requiresPhoneConfirmation = await this.hasConsecutiveNoShows(patientId, booking.noShowThreshold);
      if (requiresPhoneConfirmation) status = AppointmentStatus.PENDING;
    } else {
      status = AppointmentStatus.CONFIRMED;
    }

    let appointment: AppointmentWithRelations;
    try {
      appointment = await this.prisma.appointment.create({
        data: {
          referenceNo: appointmentRef(),
          patientId,
          doctorId: dto.doctorId,
          startAt,
          endAt,
          reason: dto.reason.trim(),
          type: dto.type,
          status,
          activeSlotKey: slotKey(dto.doctorId, startAt),
          source: isPatient ? 'ONLINE' : (dto.source ?? 'PHONE'),
          createdById: actor.userId,
        },
        include: appointmentInclude,
      });
    } catch (err) {
      throw this.slotTakenOr(err);
    }

    await this.audit.log({
      userId: actor.userId,
      action: 'CREATE',
      entity: 'Appointment',
      entityId: appointment.id,
      patientId,
      details: { startAt: startAt.toISOString(), doctorId: dto.doctorId, status },
    });
    await this.sendBookingNotice(appointment, status === AppointmentStatus.CONFIRMED ? 'confirmed' : 'received');
    if (status === AppointmentStatus.PENDING) {
      await this.notifications.notifyRoles([Role.RECEPTIONIST], {
        type: 'APPOINTMENT_PENDING',
        title: 'Appointment awaiting confirmation',
        message: requiresPhoneConfirmation
          ? `${appointment.referenceNo} needs phone confirmation (patient has repeated no-shows).`
          : `${appointment.referenceNo} is waiting for staff approval.`,
        link: `/appointments?status=PENDING`,
      });
    }
    return { ...appointment, requiresPhoneConfirmation };
  }

  async reschedule(id: string, startAtIso: string, actor: AuthUser) {
    const appt = await this.getForChange(id, actor);
    const startAt = new Date(startAtIso);
    if (startAt.getTime() === appt.startAt.getTime()) throw new BadRequestException('Choose a different time');
    const endAt = await this.scheduling.validateSlot(appt.doctorId, startAt);
    await this.assertNoPatientOverlap(appt.patientId, startAt, endAt, appt.id);

    let updated: AppointmentWithRelations;
    try {
      updated = await this.prisma.appointment.update({
        where: { id },
        data: { startAt, endAt, activeSlotKey: slotKey(appt.doctorId, startAt) },
        include: appointmentInclude,
      });
    } catch (err) {
      throw this.slotTakenOr(err);
    }
    await this.audit.log({
      userId: actor.userId,
      action: 'RESCHEDULE',
      entity: 'Appointment',
      entityId: id,
      patientId: appt.patientId,
      details: { from: appt.startAt.toISOString(), to: startAt.toISOString() },
    });
    await this.sendBookingNotice(updated, 'rescheduled');
    return updated;
  }

  async cancel(id: string, reason: string | undefined, actor: AuthUser) {
    const appt = await this.getForChange(id, actor);
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: {
        status: AppointmentStatus.CANCELLED,
        activeSlotKey: null, // frees the slot immediately (business rule 5)
        cancelledAt: new Date(),
        cancelReason: reason?.trim() || (actor.role === Role.PATIENT ? 'Cancelled by patient' : 'Cancelled by clinic'),
      },
      include: appointmentInclude,
    });
    await this.audit.log({ userId: actor.userId, action: 'CANCEL', entity: 'Appointment', entityId: id, patientId: appt.patientId });
    await this.sendBookingNotice(updated, 'cancelled');
    return updated;
  }

  async confirm(id: string, actor: AuthUser) {
    const appt = await this.findOrThrow(id);
    if (appt.status !== AppointmentStatus.PENDING) throw new BadRequestException('Only pending appointments can be confirmed');
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { status: AppointmentStatus.CONFIRMED },
      include: appointmentInclude,
    });
    await this.audit.log({ userId: actor.userId, action: 'CONFIRM', entity: 'Appointment', entityId: id, patientId: appt.patientId });
    await this.sendBookingNotice(updated, 'confirmed');
    return updated;
  }

  /** Front desk checks the patient in; they join the doctor's queue for the day (FR-4.5). */
  async checkIn(id: string, actor: AuthUser) {
    const appt = await this.findOrThrow(id);
    if (appt.status !== AppointmentStatus.CONFIRMED && appt.status !== AppointmentStatus.PENDING) {
      throw new BadRequestException(`A ${appt.status.toLowerCase().replace('_', ' ')} appointment cannot be checked in`);
    }
    const date = clinicDateString(appt.startAt);
    if (date !== clinicDateString()) throw new BadRequestException('Patients can only be checked in on the day of the appointment');
    const queueNumber = await this.prisma.nextSequence(`queue:${appt.doctorId}:${date}`);
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { status: AppointmentStatus.CHECKED_IN, checkedInAt: new Date(), queueNumber },
      include: appointmentInclude,
    });
    await this.audit.log({ userId: actor.userId, action: 'CHECK_IN', entity: 'Appointment', entityId: id, patientId: appt.patientId });
    return updated;
  }

  async markNoShow(id: string, actor: AuthUser) {
    const appt = await this.findOrThrow(id);
    if (actor.role === Role.DOCTOR && appt.doctorId !== actor.doctorId) throw new ForbiddenException('Not your appointment');
    if (!(appt.status === AppointmentStatus.CONFIRMED || appt.status === AppointmentStatus.PENDING)) {
      throw new BadRequestException('Only confirmed or pending appointments can be marked as no-show');
    }
    if (appt.startAt.getTime() > Date.now()) throw new BadRequestException('The appointment time has not passed yet');
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { status: AppointmentStatus.NO_SHOW, activeSlotKey: null },
      include: appointmentInclude,
    });
    await this.audit.log({ userId: actor.userId, action: 'NO_SHOW', entity: 'Appointment', entityId: id, patientId: appt.patientId });
    return updated;
  }

  // ---------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------

  async list(query: AppointmentQuery, actor: AuthUser) {
    const { skip, take, page, pageSize } = paginate(query);
    const where: Prisma.AppointmentWhereInput = {
      doctorId: query.doctorId,
      patientId: query.patientId,
      status: query.status,
    };
    if (actor.role === Role.PATIENT) where.patientId = actor.patientId ?? '__none__';
    if (actor.role === Role.DOCTOR) where.doctorId = actor.doctorId ?? '__none__';

    const range: Prisma.DateTimeFilter = {};
    if (query.date) {
      const { start, end } = clinicDayRange(query.date);
      range.gte = start;
      range.lt = end;
    }
    if (query.from) range.gte = clinicDayRange(query.from).start;
    if (query.to) range.lt = clinicDayRange(query.to).end;
    if (query.scope === 'upcoming') {
      range.gte = new Date();
      where.status = query.status ?? { in: ACTIVE };
    }
    if (query.scope === 'past') {
      where.OR = [{ startAt: { lt: new Date() } }, { status: { notIn: ACTIVE } }];
    }
    if (Object.keys(range).length) where.startAt = range;
    if (query.search) {
      where.AND = [
        {
          OR: [
            { referenceNo: { contains: query.search, mode: 'insensitive' } },
            { patient: { lastName: { contains: query.search, mode: 'insensitive' } } },
            { patient: { firstName: { contains: query.search, mode: 'insensitive' } } },
            { patient: { patientCode: { contains: query.search, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        skip,
        take,
        include: appointmentInclude,
        orderBy: { startAt: query.scope === 'past' ? 'desc' : 'asc' },
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return pageResult(items, total, page, pageSize);
  }

  async get(id: string, actor: AuthUser) {
    const appt = await this.findOrThrow(id);
    await this.audit.assertPatientAccess(actor, appt.patientId, 'Appointment', id);
    if (actor.role === Role.DOCTOR && appt.doctorId !== actor.doctorId) throw new ForbiddenException('Not your appointment');
    const booking = await this.settings.get('booking');
    return {
      ...appt,
      canChange:
        ACTIVE.includes(appt.status) &&
        appt.status !== AppointmentStatus.CHECKED_IN &&
        (actor.role !== Role.PATIENT || this.beforeCutoff(appt.startAt, booking.cancellationCutoffHours)),
      cancellationCutoffHours: booking.cancellationCutoffHours,
    };
  }

  /** The doctor's daily queue (FR-4.5). */
  async queue(query: QueueQuery, actor: AuthUser) {
    const doctorId = actor.role === Role.DOCTOR ? actor.doctorId! : query.doctorId;
    const date = query.date ?? clinicDateString();
    const { start, end } = clinicDayRange(date);
    const items = await this.prisma.appointment.findMany({
      where: {
        doctorId,
        startAt: { gte: start, lt: end },
        status: { in: [AppointmentStatus.CONFIRMED, AppointmentStatus.CHECKED_IN, AppointmentStatus.COMPLETED, AppointmentStatus.PENDING] },
      },
      include: {
        ...appointmentInclude,
        visit: { select: { id: true, status: true, _count: { select: { vitals: true } } } },
      },
      orderBy: [{ startAt: 'asc' }],
    });
    // Checked-in patients first by queue number, then the rest by time.
    items.sort((a, b) => {
      const rank = (s: AppointmentStatus) => (s === AppointmentStatus.CHECKED_IN ? 0 : s === AppointmentStatus.COMPLETED ? 2 : 1);
      if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
      if (a.status === AppointmentStatus.CHECKED_IN) return (a.queueNumber ?? 0) - (b.queueNumber ?? 0);
      return a.startAt.getTime() - b.startAt.getTime();
    });
    return { date, items };
  }

  /** Add-to-calendar file for a confirmed appointment. */
  async ics(id: string, actor: AuthUser) {
    const appt = await this.get(id, actor);
    const clinic = await this.settings.get('clinic');
    const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Healora//Appointments//EN',
      'BEGIN:VEVENT',
      `UID:${appt.id}@healora`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(appt.startAt)}`,
      `DTEND:${fmt(appt.endAt)}`,
      `SUMMARY:Appointment with Dr. ${appt.doctor.user.lastName} (${clinic.name})`,
      `LOCATION:${clinic.address.replace(/,/g, '\\,')}`,
      `DESCRIPTION:Reference ${appt.referenceNo}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return { filename: `${appt.referenceNo}.ics`, content: lines.join('\r\n') };
  }

  // ---------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------

  private async findOrThrow(id: string) {
    const appt = await this.prisma.appointment.findUnique({ where: { id }, include: appointmentInclude });
    if (!appt) throw new NotFoundException('Appointment not found');
    return appt;
  }

  /** Loads an appointment the actor may reschedule or cancel, enforcing the patient cutoff (FR-3.5). */
  private async getForChange(id: string, actor: AuthUser): Promise<AppointmentWithRelations> {
    const appt = await this.findOrThrow(id);
    await this.audit.assertPatientAccess(actor, appt.patientId, 'Appointment', id);
    if (actor.role === Role.DOCTOR && appt.doctorId !== actor.doctorId) throw new ForbiddenException('Not your appointment');
    if (appt.status !== AppointmentStatus.PENDING && appt.status !== AppointmentStatus.CONFIRMED) {
      throw new BadRequestException(`This appointment is already ${appt.status.toLowerCase().replace('_', ' ')}`);
    }
    if (actor.role === Role.PATIENT) {
      const { cancellationCutoffHours } = await this.settings.get('booking');
      if (!this.beforeCutoff(appt.startAt, cancellationCutoffHours)) {
        throw new BadRequestException(
          `Appointments can only be changed online up to ${cancellationCutoffHours} hours before. Please call the clinic.`,
        );
      }
    }
    return appt;
  }

  private beforeCutoff(startAt: Date, hours: number) {
    return startAt.getTime() - Date.now() >= hours * 3_600_000;
  }

  private async assertNoPatientOverlap(patientId: string, startAt: Date, endAt: Date, excludeId?: string) {
    const overlap = await this.prisma.appointment.findFirst({
      where: {
        patientId,
        id: excludeId ? { not: excludeId } : undefined,
        status: { in: ACTIVE },
        startAt: { lt: endAt },
        endAt: { gt: startAt },
      },
    });
    if (overlap) {
      throw new ConflictException('The patient already has an appointment that overlaps this time (ref ' + overlap.referenceNo + ')');
    }
  }

  private async hasConsecutiveNoShows(patientId: string, threshold: number) {
    if (threshold <= 0) return false;
    const recent = await this.prisma.appointment.findMany({
      where: { patientId, status: { in: [AppointmentStatus.COMPLETED, AppointmentStatus.NO_SHOW] } },
      orderBy: { startAt: 'desc' },
      take: threshold,
      select: { status: true },
    });
    return recent.length >= threshold && recent.every((a) => a.status === AppointmentStatus.NO_SHOW);
  }

  private slotTakenOr(err: unknown) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return new ConflictException({
        message: 'Sorry, that time slot was just taken. Please choose another time.',
        code: 'SLOT_TAKEN',
      });
    }
    return err;
  }

  private async sendBookingNotice(appt: Appointment & { doctor: { user: { lastName: string } } }, kind: string) {
    const when = formatClinicDateTime(appt.startAt);
    const doctor = `Dr. ${appt.doctor.user.lastName}`;
    const messages: Record<string, { title: string; message: string }> = {
      confirmed: { title: 'Appointment confirmed', message: `Your appointment with ${doctor} on ${when} is confirmed (ref ${appt.referenceNo}).` },
      received: {
        title: 'Appointment request received',
        message: `We received your appointment request with ${doctor} on ${when} (ref ${appt.referenceNo}). The clinic will confirm it soon.`,
      },
      rescheduled: { title: 'Appointment rescheduled', message: `Your appointment with ${doctor} is now on ${when} (ref ${appt.referenceNo}).` },
      cancelled: { title: 'Appointment cancelled', message: `Your appointment with ${doctor} on ${when} (ref ${appt.referenceNo}) was cancelled.` },
    };
    await this.notifications.notifyPatient(appt.patientId, {
      type: `APPOINTMENT_${kind.toUpperCase()}`,
      ...messages[kind],
      link: '/portal/appointments',
    });
  }
}
