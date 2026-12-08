import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { LabOrderStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser } from '../common/decorators';
import { labOrderNo } from '../common/codes';
import { pageResult, paginate } from '../common/pagination';
import { LabFilesService } from './lab-files.service';
import {
  CreateLabOrderDto,
  EnterResultsDto,
  LabOrderQuery,
  ReleaseResultDto,
  ResultValueDto,
  UpsertLabTestDto,
} from './lab.dto';

const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];

const orderInclude = {
  labTest: { include: { parameters: { orderBy: { sortOrder: 'asc' } } } },
  patient: { select: { id: true, patientCode: true, firstName: true, lastName: true, birthDate: true, sex: true } },
  doctor: { select: { id: true, specialty: true, licenseNumber: true, user: { select: { firstName: true, lastName: true } } } },
  values: { orderBy: { sortOrder: 'asc' } },
  resultedBy: { select: { firstName: true, lastName: true } },
  releasedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.LabOrderInclude;

type OrderWithRelations = Prisma.LabOrderGetPayload<{ include: typeof orderInclude }>;

/** Flags a value outside its reference range (FR-7.4). */
export function evaluateValue(v: ResultValueDto): { isAbnormal: boolean; flag: string | null } {
  const numeric = Number(v.value.replace(/,/g, ''));
  if (!Number.isNaN(numeric) && v.value.trim() !== '') {
    if (v.refLow !== undefined && v.refLow !== null && numeric < v.refLow) return { isAbnormal: true, flag: 'L' };
    if (v.refHigh !== undefined && v.refHigh !== null && numeric > v.refHigh) return { isAbnormal: true, flag: 'H' };
    return { isAbnormal: false, flag: null };
  }
  if (v.refText) {
    const abnormal = v.value.trim().toLowerCase() !== v.refText.trim().toLowerCase();
    return { isAbnormal: abnormal, flag: abnormal ? 'A' : null };
  }
  return { isAbnormal: false, flag: null };
}

@Injectable()
export class LabService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private files: LabFilesService,
  ) {}

  // ---------------------------------------------------------------
  // Test catalog (FR-7.1)
  // ---------------------------------------------------------------

  listTests(includeInactive = false) {
    return this.prisma.labTest.findMany({
      where: includeInactive ? undefined : { isActive: true },
      include: { parameters: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  async createTest(dto: UpsertLabTestDto, actor: AuthUser) {
    const { parameters, ...data } = dto;
    const test = await this.prisma.labTest.create({
      data: {
        ...data,
        code: data.code.trim().toUpperCase(),
        parameters: parameters ? { create: parameters.map((p, i) => ({ ...p, sortOrder: p.sortOrder ?? i })) } : undefined,
      },
      include: { parameters: true },
    });
    await this.audit.log({ userId: actor.userId, action: 'CREATE', entity: 'LabTest', entityId: test.id });
    return test;
  }

  async updateTest(id: string, dto: UpsertLabTestDto, actor: AuthUser) {
    const { parameters, ...data } = dto;
    const test = await this.prisma.$transaction(async (tx) => {
      if (parameters) {
        await tx.labTestParameter.deleteMany({ where: { labTestId: id } });
        await tx.labTestParameter.createMany({
          data: parameters.map((p, i) => ({ ...p, labTestId: id, sortOrder: p.sortOrder ?? i })),
        });
      }
      return tx.labTest.update({
        where: { id },
        data: { ...data, code: data.code?.trim().toUpperCase() },
        include: { parameters: { orderBy: { sortOrder: 'asc' } } },
      });
    });
    await this.audit.log({ userId: actor.userId, action: 'UPDATE', entity: 'LabTest', entityId: id });
    return test;
  }

  // ---------------------------------------------------------------
  // Orders
  // ---------------------------------------------------------------

  async createOrders(dto: CreateLabOrderDto, actor: AuthUser) {
    const visit = await this.prisma.visit.findUnique({ where: { id: dto.visitId } });
    if (!visit) throw new NotFoundException('Visit not found');
    if (visit.doctorId !== actor.doctorId) throw new ForbiddenException('Only the attending doctor can order tests for this visit');

    const tests = await this.prisma.labTest.findMany({ where: { id: { in: dto.labTestIds }, isActive: true } });
    if (tests.length !== new Set(dto.labTestIds).size) throw new BadRequestException('One or more tests are not in the catalog');

    const orders: OrderWithRelations[] = [];
    for (const test of tests) {
      const seq = await this.prisma.nextSequence('labOrder');
      const order = await this.prisma.labOrder.create({
        data: {
          orderNo: labOrderNo(seq),
          visitId: visit.id,
          patientId: visit.patientId,
          doctorId: visit.doctorId,
          labTestId: test.id,
          clinicalNotes: dto.clinicalNotes?.trim() || null,
          inClinicOnly: test.isSensitive,
        },
        include: orderInclude,
      });
      orders.push(order);
      await this.audit.log({ userId: actor.userId, action: 'CREATE', entity: 'LabOrder', entityId: order.id, patientId: visit.patientId });
    }
    await this.notifications.notifyRoles([Role.LAB_STAFF], {
      type: 'LAB_ORDERED',
      title: 'New lab order',
      message: `${orders.length} new test(s) ordered: ${orders.map((o) => o.orderNo).join(', ')}.`,
      link: '/lab',
    });
    return orders;
  }

  async list(query: LabOrderQuery, actor: AuthUser) {
    const { skip, take, page, pageSize } = paginate(query);
    const statuses = query.status
      ?.split(',')
      .map((s) => s.trim())
      .filter((s): s is LabOrderStatus => s in LabOrderStatus);
    const where: Prisma.LabOrderWhereInput = {
      patientId: query.patientId,
      status: statuses?.length ? { in: statuses } : undefined,
    };
    if (actor.role === Role.PATIENT) {
      where.patientId = actor.patientId ?? '__none__';
      where.status = LabOrderStatus.RELEASED; // never visible before release (business rule 4)
    }
    if (actor.role === Role.DOCTOR && query.mine === 'true') where.doctorId = actor.doctorId ?? '__none__';
    if (query.search) {
      where.OR = [
        { orderNo: { contains: query.search, mode: 'insensitive' } },
        { labTest: { name: { contains: query.search, mode: 'insensitive' } } },
        { patient: { lastName: { contains: query.search, mode: 'insensitive' } } },
        { patient: { patientCode: { contains: query.search, mode: 'insensitive' } } },
      ];
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.labOrder.findMany({
        where,
        skip,
        take,
        include: orderInclude,
        orderBy: actor.role === Role.PATIENT ? { releasedAt: 'desc' } : { createdAt: 'desc' },
      }),
      this.prisma.labOrder.count({ where }),
    ]);
    return pageResult(
      items.map((o) => this.forViewer(o, actor)),
      total,
      page,
      pageSize,
    );
  }

  async get(id: string, actor: AuthUser) {
    const order = await this.loadForViewer(id, actor);
    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'LabOrder', entityId: id, patientId: order.patientId });
    return this.forViewer(order, actor);
  }

  async updateStatus(id: string, status: LabOrderStatus, actor: AuthUser) {
    const order = await this.findOrThrow(id);
    const allowed: Partial<Record<LabOrderStatus, LabOrderStatus[]>> = {
      [LabOrderStatus.ORDERED]: [LabOrderStatus.SPECIMEN_COLLECTED, LabOrderStatus.CANCELLED],
      [LabOrderStatus.SPECIMEN_COLLECTED]: [LabOrderStatus.IN_PROGRESS, LabOrderStatus.CANCELLED],
      [LabOrderStatus.IN_PROGRESS]: [LabOrderStatus.CANCELLED],
    };
    if (!allowed[order.status]?.includes(status)) {
      throw new BadRequestException(`Cannot move an order from ${order.status} to ${status}`);
    }
    if (status === LabOrderStatus.CANCELLED && actor.role === Role.DOCTOR && order.doctorId !== actor.doctorId) {
      throw new ForbiddenException('Only the ordering doctor can cancel this order');
    }
    const updated = await this.prisma.labOrder.update({
      where: { id },
      data: { status, specimenCollectedAt: status === LabOrderStatus.SPECIMEN_COLLECTED ? new Date() : undefined },
      include: orderInclude,
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'UPDATE_STATUS',
      entity: 'LabOrder',
      entityId: id,
      patientId: order.patientId,
      details: { from: order.status, to: status },
    });
    return updated;
  }

  /** Lab staff enter structured values (FR-7.3); out-of-range values are flagged (FR-7.4). */
  async enterResults(id: string, dto: EnterResultsDto, actor: AuthUser) {
    const order = await this.findOrThrow(id);
    const editable: LabOrderStatus[] = [
      LabOrderStatus.ORDERED,
      LabOrderStatus.SPECIMEN_COLLECTED,
      LabOrderStatus.IN_PROGRESS,
      LabOrderStatus.RESULTED,
    ];
    if (!editable.includes(order.status)) throw new BadRequestException('Results can no longer be changed for this order');
    if (!dto.values.length && !order.fileStorageKey) throw new BadRequestException('Enter at least one value or upload a report');

    await this.prisma.$transaction([
      this.prisma.labResultValue.deleteMany({ where: { labOrderId: id } }),
      this.prisma.labResultValue.createMany({
        data: dto.values.map((v, i) => ({
          labOrderId: id,
          parameterName: v.parameterName.trim(),
          value: v.value.trim(),
          unit: v.unit?.trim() || null,
          refLow: v.refLow ?? null,
          refHigh: v.refHigh ?? null,
          refText: v.refText?.trim() || null,
          sortOrder: i,
          ...evaluateValue(v),
        })),
      }),
      this.prisma.labOrder.update({
        where: { id },
        data: {
          status: LabOrderStatus.RESULTED,
          remarks: dto.remarks?.trim() || null,
          resultedAt: new Date(),
          resultedById: actor.userId,
          specimenCollectedAt: order.specimenCollectedAt ?? new Date(),
        },
      }),
    ]);
    await this.audit.log({ userId: actor.userId, action: 'RESULT', entity: 'LabOrder', entityId: id, patientId: order.patientId });
    return this.afterResulted(id, actor);
  }

  /** PDF/JPG/PNG report upload, max 10 MB (FR-7.3, section 5.6). */
  async uploadFile(id: string, file: Express.Multer.File | undefined, actor: AuthUser) {
    if (!file) throw new BadRequestException('Choose a PDF, JPG, or PNG file');
    if (!ALLOWED_MIME.includes(file.mimetype)) throw new BadRequestException('Only PDF, JPG, and PNG files are accepted');
    const order = await this.findOrThrow(id);
    if (order.status === LabOrderStatus.RELEASED || order.status === LabOrderStatus.CANCELLED) {
      throw new BadRequestException('Files can no longer be changed for this order');
    }
    const storageKey = await this.files.save(file.buffer);
    await this.prisma.labOrder.update({
      where: { id },
      data: {
        fileStorageKey: storageKey,
        fileName: file.originalname.slice(0, 200),
        fileMime: file.mimetype,
        status: LabOrderStatus.RESULTED,
        resultedAt: order.resultedAt ?? new Date(),
        resultedById: order.resultedById ?? actor.userId,
        specimenCollectedAt: order.specimenCollectedAt ?? new Date(),
      },
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'UPLOAD',
      entity: 'LabOrder',
      entityId: id,
      patientId: order.patientId,
      details: { fileName: file.originalname, size: file.size },
    });
    return this.afterResulted(id, actor);
  }

  async downloadFile(id: string, actor: AuthUser) {
    const order = await this.loadForViewer(id, actor);
    if (!order.fileStorageKey) throw new NotFoundException('No file attached to this result');
    if (actor.role === Role.PATIENT && order.inClinicOnly) throw new ForbiddenException('This result is released at the clinic only');
    const content = await this.files.read(order.fileStorageKey);
    await this.audit.log({ userId: actor.userId, action: 'DOWNLOAD', entity: 'LabOrderFile', entityId: id, patientId: order.patientId });
    return { content, fileName: order.fileName ?? `${order.orderNo}`, mime: order.fileMime ?? 'application/octet-stream' };
  }

  /** Doctor review and release to the portal (FR-7.5, FR-7.9, FR-7.11). */
  async release(id: string, dto: ReleaseResultDto, actor: AuthUser) {
    const order = await this.findOrThrow(id);
    if (order.status !== LabOrderStatus.RESULTED) throw new BadRequestException('Only resulted tests can be released');
    const inClinicOnly = order.labTest.isSensitive ? !dto.allowOnline : false;
    const released = await this.prisma.labOrder.update({
      where: { id },
      data: {
        status: LabOrderStatus.RELEASED,
        interpretation: dto.interpretation?.trim() || null,
        inClinicOnly,
        releasedAt: new Date(),
        releasedById: actor.userId,
      },
      include: orderInclude,
    });
    await this.audit.log({
      userId: actor.userId,
      action: 'RELEASE',
      entity: 'LabOrder',
      entityId: id,
      patientId: order.patientId,
      details: { inClinicOnly },
    });
    await this.notifyReleased(released);
    return released;
  }

  /** Values over time for one test, for the patient's trend chart (FR-7.7). */
  async trends(labTestId: string, patientIdParam: string | undefined, actor: AuthUser) {
    const patientId = actor.role === Role.PATIENT ? actor.patientId : patientIdParam;
    if (!patientId) throw new BadRequestException('Choose a patient');
    const orders = await this.prisma.labOrder.findMany({
      where: {
        patientId,
        labTestId,
        status: LabOrderStatus.RELEASED,
        ...(actor.role === Role.PATIENT ? { inClinicOnly: false } : {}),
      },
      include: { values: true, labTest: { select: { name: true } } },
      orderBy: { releasedAt: 'asc' },
    });
    const series = new Map<string, { unit: string | null; refLow: number | null; refHigh: number | null; points: { date: Date; value: number; flag: string | null }[] }>();
    for (const order of orders) {
      for (const v of order.values) {
        const value = Number(v.value.replace(/,/g, ''));
        if (Number.isNaN(value)) continue;
        if (!series.has(v.parameterName)) series.set(v.parameterName, { unit: v.unit, refLow: v.refLow, refHigh: v.refHigh, points: [] });
        series.get(v.parameterName)!.points.push({ date: order.releasedAt ?? order.createdAt, value, flag: v.flag });
      }
    }
    await this.audit.log({ userId: actor.userId, action: 'VIEW', entity: 'LabTrend', entityId: labTestId, patientId });
    return {
      testName: orders[0]?.labTest.name ?? null,
      parameters: [...series.entries()].map(([name, s]) => ({ name, ...s })),
    };
  }

  // ---------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------

  private async findOrThrow(id: string) {
    const order = await this.prisma.labOrder.findUnique({ where: { id }, include: orderInclude });
    if (!order) throw new NotFoundException('Lab order not found');
    return order;
  }

  /** Patients can only reach their own released results. */
  private async loadForViewer(id: string, actor: AuthUser) {
    const order = await this.findOrThrow(id);
    if (actor.role === Role.PATIENT) {
      await this.audit.assertPatientAccess(actor, order.patientId, 'LabOrder', id);
      if (order.status !== LabOrderStatus.RELEASED) throw new NotFoundException('Lab result not found');
    }
    return order;
  }

  /** Hides values and files of in-clinic-only results from the patient. */
  private forViewer(order: OrderWithRelations, actor: AuthUser) {
    const base = { ...order, hasFile: !!order.fileStorageKey, fileStorageKey: undefined };
    if (actor.role === Role.PATIENT && order.inClinicOnly) {
      return { ...base, values: [], remarks: null, interpretation: null, hasFile: false, fileName: null };
    }
    return base;
  }

  private async afterResulted(id: string, actor: AuthUser) {
    const order = await this.findOrThrow(id);
    if (order.labTest.autoRelease && !order.labTest.isSensitive) {
      const released = await this.prisma.labOrder.update({
        where: { id },
        data: { status: LabOrderStatus.RELEASED, releasedAt: new Date(), releasedById: actor.userId },
        include: orderInclude,
      });
      await this.audit.log({ userId: actor.userId, action: 'AUTO_RELEASE', entity: 'LabOrder', entityId: id, patientId: order.patientId });
      await this.notifyReleased(released);
      return released;
    }
    const doctor = await this.prisma.doctor.findUnique({ where: { id: order.doctorId }, select: { userId: true } });
    if (doctor) {
      await this.notifications.notifyUser(doctor.userId, {
        type: 'LAB_RESULTED',
        title: 'Lab result ready for review',
        message: `${order.labTest.name} (${order.orderNo}) is ready for your review and release.`,
        link: `/lab/${order.id}`,
        channels: ['IN_APP'],
      });
    }
    return order;
  }

  private async notifyReleased(order: OrderWithRelations) {
    await this.notifications.notifyPatient(order.patientId, {
      type: 'LAB_RESULT_RELEASED',
      title: order.inClinicOnly ? 'Your lab result is ready at the clinic' : 'New lab result available',
      message: order.inClinicOnly
        ? 'One of your lab results is ready. Please visit the clinic to receive it.'
        : 'A new lab result is available. Log in to Healora to view it.',
      link: `/portal/lab-results/${order.id}`,
    });
  }
}
