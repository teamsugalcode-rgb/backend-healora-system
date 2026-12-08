import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import {
  addDays,
  clinicDateString,
  clinicDateTimeToUtc,
  clinicDayRange,
  clinicTimeString,
  dateOnly,
  dayOfWeek,
  minutesOf,
  timeOf,
} from '../common/time';

export interface Slot {
  time: string;
  startAt: string;
  endAt: string;
  available: boolean;
}

export interface DayAvailability {
  date: string;
  dayOfWeek: number;
  working: boolean;
  blocked: boolean;
  blockedReason?: string | null;
  slots: Slot[];
}

export const slotKey = (doctorId: string, startAt: Date) => `${doctorId}|${startAt.toISOString()}`;

/** Builds bookable time slots from each doctor's weekly hours, breaks, and blocked dates (FR-3.2, FR-4.1, FR-4.2). */
@Injectable()
export class SchedulingService {
  constructor(
    private prisma: PrismaService,
    private settings: SettingsService,
  ) {}

  async availability(doctorId: string, from?: string, days = 14): Promise<DayAvailability[]> {
    const doctor = await this.prisma.doctor.findUnique({ where: { id: doctorId } });
    if (!doctor || !doctor.isActive) throw new NotFoundException('Doctor not found');

    const { maxDaysAhead } = await this.settings.get('booking');
    const today = clinicDateString();
    const start = from && from > today ? from : today;
    const lastAllowed = addDays(today, maxDaysAhead);
    const dates: string[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(start, i);
      if (d > lastAllowed) break;
      dates.push(d);
    }
    if (!dates.length) return [];

    const rangeStart = clinicDayRange(dates[0]).start;
    const rangeEnd = clinicDayRange(dates[dates.length - 1]).end;
    const [schedules, blocked, booked] = await Promise.all([
      this.prisma.doctorSchedule.findMany({ where: { doctorId, isActive: true } }),
      this.prisma.doctorBlockedDate.findMany({
        where: { doctorId, date: { gte: dateOnly(dates[0]), lte: dateOnly(dates[dates.length - 1]) } },
      }),
      this.prisma.appointment.findMany({
        where: { doctorId, activeSlotKey: { not: null }, startAt: { gte: rangeStart, lt: rangeEnd } },
        select: { activeSlotKey: true },
      }),
    ]);
    const bookedKeys = new Set(booked.map((b) => b.activeSlotKey));
    const blockedByDate = new Map(blocked.map((b) => [b.date.toISOString().slice(0, 10), b]));
    const now = Date.now();

    return dates.map((date) => {
      const dow = dayOfWeek(date);
      const schedule = schedules.find((s) => s.dayOfWeek === dow);
      const block = blockedByDate.get(date);
      const day: DayAvailability = {
        date,
        dayOfWeek: dow,
        working: !!schedule,
        blocked: !!block,
        blockedReason: block?.reason ?? null,
        slots: [],
      };
      if (!schedule || block) return day;

      for (const minute of this.slotMinutes(schedule)) {
        const startAt = clinicDateTimeToUtc(date, timeOf(minute));
        if (startAt.getTime() <= now) continue;
        const endAt = new Date(startAt.getTime() + schedule.slotMinutes * 60_000);
        day.slots.push({
          time: timeOf(minute),
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          available: !bookedKeys.has(slotKey(doctorId, startAt)),
        });
      }
      return day;
    });
  }

  /**
   * Confirms a start time is a real slot on the doctor's schedule (not blocked, not past)
   * and returns its end time. Does not check whether it is already taken — the unique
   * slot key on Appointment does that atomically.
   */
  async validateSlot(doctorId: string, startAt: Date, options: { allowPast?: boolean } = {}) {
    if (Number.isNaN(startAt.getTime())) throw new BadRequestException('Invalid appointment time');
    const doctor = await this.prisma.doctor.findUnique({ where: { id: doctorId } });
    if (!doctor || !doctor.isActive) throw new NotFoundException('Doctor not found');

    const date = clinicDateString(startAt);
    const time = clinicTimeString(startAt);
    const { maxDaysAhead } = await this.settings.get('booking');
    if (!options.allowPast && startAt.getTime() <= Date.now()) {
      throw new BadRequestException('That time has already passed. Choose another slot.');
    }
    if (date > addDays(clinicDateString(), maxDaysAhead)) {
      throw new BadRequestException(`Appointments can be booked up to ${maxDaysAhead} days ahead`);
    }
    const [schedule, block] = await Promise.all([
      this.prisma.doctorSchedule.findUnique({ where: { doctorId_dayOfWeek: { doctorId, dayOfWeek: dayOfWeek(date) } } }),
      this.prisma.doctorBlockedDate.findUnique({ where: { doctorId_date: { doctorId, date: dateOnly(date) } } }),
    ]);
    if (!schedule || !schedule.isActive) throw new BadRequestException('The doctor does not hold clinic on that day');
    if (block) throw new BadRequestException('The doctor is not available on that date');
    if (!this.slotMinutes(schedule).includes(minutesOf(time))) {
      throw new BadRequestException('That time is not one of the doctor’s available slots');
    }
    return new Date(startAt.getTime() + schedule.slotMinutes * 60_000);
  }

  private slotMinutes(schedule: { startTime: string; endTime: string; slotMinutes: number; breakStart: string | null; breakEnd: string | null }) {
    const result: number[] = [];
    const end = minutesOf(schedule.endTime);
    const breakStart = schedule.breakStart ? minutesOf(schedule.breakStart) : null;
    const breakEnd = schedule.breakEnd ? minutesOf(schedule.breakEnd) : null;
    for (let m = minutesOf(schedule.startTime); m + schedule.slotMinutes <= end; m += schedule.slotMinutes) {
      const overlapsBreak = breakStart !== null && breakEnd !== null && m < breakEnd && m + schedule.slotMinutes > breakStart;
      if (!overlapsBreak) result.push(m);
    }
    return result;
  }
}
