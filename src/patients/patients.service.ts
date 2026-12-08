import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { LabOrderStatus, Prisma, PrivacyRequestStatus, PrivacyRequestType, Role, VisitStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser } from '../common/decorators';
import { PageQuery, pageResult, paginate } from '../common/pagination';
import { normalizeMobile } from '../common/phone';
import { patientCode } from '../common/codes';
import { dateOnly } from '../common/time';
import {
  CreateHealthItemDto,
  CreatePatientDto,
  CreatePrivacyRequestDto,
  UpdateMyProfileDto,
  UpdatePatientDto,
  UpdatePrivacyRequestDto,
} from './patients.dto';

const CONSENT_VERSION = '1.0';

@Injectable()
export class PatientsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------
  // Staff: search, register walk-ins, view and edit
  // ---------------------------------------------------------------

  async search(query: PageQuery & { includeInactive?: boolean }) {
    const { skip, take, page, pageSize } = paginate(query);
    const term = query.search?.trim();
    const where: Prisma.PatientWhereInput = {
      isActive: query.includeInactive ? undefined : true,
      ...(term
        ? {
            OR: [
              { patientCode: { contains: term, mode: 'insensitive' } },
              { firstName: { contains: term, mode: 'insensitive' } },
              { lastName: { contains: term, mode: 'insensitive' } },
              { mobile: { contains: term.replace(/[^\d]/g, '') || term } },
              { email: { contains: term, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.patient.findMany({
        where,
        skip,
        take,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        select: {
          id: true,
          patientCode: true,
          firstName: true,
          middleName: true,
          lastName: true,
          birthDate: true,
          sex: true,
          mobile: true,
          email: true,
          userId: true,
          isActive: true,
          createdAt: true,
        },
      }),
      this.prisma.patient.count({ where }),
    ]);
    return pageResult(items, total, page, pageSize);
  }

  async create(dto: CreatePatientDto, actor: AuthUser) {
    const mobile = normalizeMobile(dto.mobile);
    if (!mobile) throw new BadRequestException('Enter a valid Philippine mobile number, e.g. 09171234567');
    const seq = await this.prisma.nextSequence('patient');
    const { consent: _consent, birthDate, ...rest } = dto;
    const patient = await this.prisma.patient.create({
      data: {
        ...rest,
        email: dto.email?.trim().toLowerCase() || null,
        mobile,
        birthDate: dateOnly(birthDate),
        patientCode: patientCode(seq),
        consentGivenAt: new Date(),
        consentVersion: CONSENT_VERSION,
      },
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'CREATE',
      entity: 'Patient',
      entityId: patient.id,
      patientId: patient.id,
      details: { source: 'staff-registration' },
    });
    return patient;
  }

  async get(id: string, actor: AuthUser) {
    await this.audit.assertPatientAccess(actor, id);
    const patient = await this.prisma.patient.findUnique({
      where: { id },
      include: {
        healthItems: {
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          include: { verifiedBy: { select: { firstName: true, lastName: true } } },
        },
        user: { select: { id: true, status: true, email: true, mobile: true } },
      },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'Patient', entityId: id, patientId: id });
    return patient;
  }

  async update(id: string, dto: UpdatePatientDto, actor: AuthUser) {
    const before = await this.prisma.patient.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Patient not found');
    const mobile = dto.mobile ? normalizeMobile(dto.mobile) : undefined;
    if (dto.mobile && !mobile) throw new BadRequestException('Enter a valid Philippine mobile number');
    const { birthDate, ...rest } = dto;
    const patient = await this.prisma.patient.update({
      where: { id },
      data: {
        ...rest,
        mobile: mobile ?? undefined,
        email: dto.email?.trim().toLowerCase(),
        birthDate: birthDate ? dateOnly(birthDate) : undefined,
      },
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'UPDATE',
      entity: 'Patient',
      entityId: id,
      patientId: id,
      details: { fields: Object.keys(dto) },
    });
    return patient;
  }

  /** Records that may be the same person — used to link a self-registered account (FR-1.7). */
  async possibleMatches(id: string) {
    const patient = await this.prisma.patient.findUnique({ where: { id } });
    if (!patient) throw new NotFoundException('Patient not found');
    return this.prisma.patient.findMany({
      where: {
        id: { not: id },
        isActive: true,
        OR: [
          { lastName: { equals: patient.lastName, mode: 'insensitive' }, birthDate: patient.birthDate },
          { mobile: patient.mobile },
        ],
      },
      select: { id: true, patientCode: true, firstName: true, lastName: true, birthDate: true, mobile: true, userId: true },
    });
  }

  /**
   * Merges a self-registered record into the existing clinic record once staff confirm the match:
   * the portal account and all of its records move over, and the duplicate is deactivated.
   */
  async linkAccount(existingId: string, accountPatientId: string, actor: AuthUser) {
    if (existingId === accountPatientId) throw new BadRequestException('Choose two different records');
    const [existing, account] = await Promise.all([
      this.prisma.patient.findUnique({ where: { id: existingId } }),
      this.prisma.patient.findUnique({ where: { id: accountPatientId } }),
    ]);
    if (!existing || !account) throw new NotFoundException('Patient not found');
    if (!account.userId) throw new BadRequestException('The selected record has no portal account to link');
    if (existing.userId) throw new BadRequestException('The clinic record is already linked to a portal account');

    await this.prisma.$transaction(async (tx) => {
      const where = { patientId: accountPatientId };
      const data = { patientId: existingId };
      await tx.appointment.updateMany({ where, data });
      await tx.visit.updateMany({ where, data });
      await tx.prescription.updateMany({ where, data });
      await tx.labOrder.updateMany({ where, data });
      await tx.healthItem.updateMany({ where, data });
      await tx.privacyRequest.updateMany({ where, data });
      await tx.patient.update({ where: { id: accountPatientId }, data: { userId: null, isActive: false } });
      await tx.patient.update({
        where: { id: existingId },
        data: {
          userId: account.userId,
          email: existing.email ?? account.email,
          consentGivenAt: account.consentGivenAt ?? existing.consentGivenAt,
          consentVersion: account.consentVersion ?? existing.consentVersion,
        },
      });
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'LINK_ACCOUNT',
      entity: 'Patient',
      entityId: existingId,
      patientId: existingId,
      details: { mergedFrom: accountPatientId },
    });
    return this.prisma.patient.findUnique({ where: { id: existingId } });
  }

  /** Chronological history across visits (FR-5.3) — doctors and nurses only. */
  async history(id: string, actor: AuthUser) {
    const patient = await this.prisma.patient.findUnique({ where: { id }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    const visits = await this.prisma.visit.findMany({
      where: { patientId: id },
      orderBy: { createdAt: 'desc' },
      include: {
        doctor: { include: { user: { select: { firstName: true, lastName: true } } } },
        vitals: { orderBy: { recordedAt: 'asc' } },
        amendments: { orderBy: { createdAt: 'asc' }, include: { author: { select: { firstName: true, lastName: true } } } },
        prescriptions: { include: { items: true } },
        labOrders: { include: { labTest: { select: { name: true, code: true } }, values: true } },
        appointment: { select: { referenceNo: true, startAt: true, type: true, reason: true } },
      },
    });
    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'PatientHistory', entityId: id, patientId: id });
    if (actor.role === Role.NURSE) {
      // Nurses see limited consultation content (role matrix: View/limited).
      return visits.map(({ internalNotes: _i, ...v }) => v);
    }
    return visits;
  }

  // ---------------------------------------------------------------
  // Patient self-service (FR-2.1)
  // ---------------------------------------------------------------

  private requirePatient(actor: AuthUser) {
    if (!actor.patientId) throw new ForbiddenException('This account has no patient record');
    return actor.patientId;
  }

  async myProfile(actor: AuthUser) {
    return this.get(this.requirePatient(actor), actor);
  }

  async updateMyProfile(dto: UpdateMyProfileDto, actor: AuthUser) {
    const id = this.requirePatient(actor);
    const mobile = dto.mobile ? normalizeMobile(dto.mobile) : undefined;
    if (dto.mobile && !mobile) throw new BadRequestException('Enter a valid Philippine mobile number');
    const patient = await this.prisma.patient.update({
      where: { id },
      data: { ...dto, mobile: mobile ?? undefined, email: dto.email?.trim().toLowerCase() },
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'UPDATE',
      entity: 'Patient',
      entityId: id,
      patientId: id,
      details: { fields: Object.keys(dto), by: 'patient' },
    });
    return patient;
  }

  // ---------------------------------------------------------------
  // Allergies, conditions, medications (FR-2.2)
  // ---------------------------------------------------------------

  async addHealthItem(patientId: string, dto: CreateHealthItemDto, actor: AuthUser) {
    await this.audit.assertPatientAccess(actor, patientId);
    const isClinician = actor.role === Role.DOCTOR;
    const item = await this.prisma.healthItem.create({
      data: {
        patientId,
        type: dto.type,
        name: dto.name.trim(),
        details: dto.details?.trim() || null,
        verifiedById: isClinician ? actor.userId : null,
        verifiedAt: isClinician ? new Date() : null,
      },
    });
    await this.audit.log({ userId: actor.userId, action: 'CREATE', entity: 'HealthItem', entityId: item.id, patientId });
    return item;
  }

  async verifyHealthItem(id: string, actor: AuthUser) {
    const item = await this.prisma.healthItem.update({
      where: { id },
      data: { verifiedById: actor.userId, verifiedAt: new Date() },
    });
    await this.audit.log({ userId: actor.userId, action: 'VERIFY', entity: 'HealthItem', entityId: id, patientId: item.patientId });
    return item;
  }

  async deactivateHealthItem(id: string, actor: AuthUser) {
    const item = await this.prisma.healthItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Item not found');
    await this.audit.assertPatientAccess(actor, item.patientId, 'HealthItem', id);
    const updated = await this.prisma.healthItem.update({ where: { id }, data: { isActive: false } });
    await this.audit.log({ userId: actor.userId, action: 'DEACTIVATE', entity: 'HealthItem', entityId: id, patientId: item.patientId });
    return updated;
  }

  // ---------------------------------------------------------------
  // Data privacy (NFR-1.6, NFR-1.7)
  // ---------------------------------------------------------------

  async exportMyData(actor: AuthUser) {
    const id = this.requirePatient(actor);
    const data = await this.prisma.patient.findUnique({
      where: { id },
      include: {
        healthItems: true,
        appointments: { include: { doctor: { include: { user: { select: { firstName: true, lastName: true } } } } } },
        visits: {
          where: { status: VisitStatus.FINALIZED },
          select: {
            id: true,
            createdAt: true,
            chiefComplaint: true,
            diagnosis: true,
            treatmentPlan: true,
            notes: true,
            vitals: true,
          },
        },
        prescriptions: { include: { items: true } },
        labOrders: {
          where: { status: LabOrderStatus.RELEASED, inClinicOnly: false },
          include: { labTest: { select: { name: true } }, values: true },
        },
        privacyRequests: true,
      },
    });
    await this.audit.log({ userId: actor.userId, action: 'EXPORT', entity: 'Patient', entityId: id, patientId: id });
    return { exportedAt: new Date().toISOString(), patient: data };
  }

  async createPrivacyRequest(dto: CreatePrivacyRequestDto, actor: AuthUser) {
    const patientId = this.requirePatient(actor);
    const request = await this.prisma.privacyRequest.create({
      data: { patientId, type: dto.type, details: dto.details?.trim() || null },
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'CREATE',
      entity: 'PrivacyRequest',
      entityId: request.id,
      patientId,
      details: { type: dto.type },
    });
    await this.notifications.notifyRoles([Role.ADMIN], {
      type: 'PRIVACY_REQUEST',
      title: 'New data privacy request',
      message: 'A patient submitted a data privacy request. Review it in Privacy Requests.',
      link: '/admin/privacy-requests',
    });
    return request;
  }

  myPrivacyRequests(actor: AuthUser) {
    return this.prisma.privacyRequest.findMany({
      where: { patientId: this.requirePatient(actor) },
      orderBy: { createdAt: 'desc' },
    });
  }

  listPrivacyRequests(status?: PrivacyRequestStatus) {
    return this.prisma.privacyRequest.findMany({
      where: { status },
      orderBy: { createdAt: 'desc' },
      include: { patient: { select: { id: true, patientCode: true, firstName: true, lastName: true } } },
    });
  }

  async updatePrivacyRequest(id: string, dto: UpdatePrivacyRequestDto, actor: AuthUser) {
    const request = await this.prisma.privacyRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Request not found');
    const resolved = dto.status === PrivacyRequestStatus.RESOLVED;
    const updated = await this.prisma.privacyRequest.update({
      where: { id },
      data: { status: dto.status, response: dto.response, resolvedAt: resolved ? new Date() : null },
    });
    if (resolved && request.type === PrivacyRequestType.WITHDRAW_CONSENT) {
      await this.prisma.patient.update({ where: { id: request.patientId }, data: { consentWithdrawnAt: new Date() } });
    }
    await this.audit.log({
      userId: actor.userId,
      action: 'UPDATE',
      entity: 'PrivacyRequest',
      entityId: id,
      patientId: request.patientId,
      details: { status: dto.status },
    });
    await this.notifications.notifyPatient(request.patientId, {
      type: 'PRIVACY_REQUEST_UPDATE',
      title: 'Your data privacy request was updated',
      message: 'There is an update on your data privacy request. Log in to Healora to view it.',
      link: '/portal/profile',
    });
    return updated;
  }
}
