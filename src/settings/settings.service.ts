import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ClinicSettings {
  clinic: {
    name: string;
    tagline: string;
    address: string;
    phone: string;
    email: string;
  };
  booking: {
    autoConfirm: boolean; // FR-3.8
    cancellationCutoffHours: number; // FR-3.5 (default 4)
    noShowThreshold: number; // Business rule 2 (default 3)
    maxDaysAhead: number;
  };
  reminders: {
    hoursBefore: number[]; // FR-3.6 (default 24 and 2)
  };
  prescriptions: {
    restrictControlledDownload: boolean; // FR-6.10
  };
}

export const DEFAULT_SETTINGS: ClinicSettings = {
  clinic: {
    name: 'Healora Clinic',
    tagline: 'Your care, one login away.',
    address: '123 Wellness Avenue, Quezon City, Metro Manila',
    phone: '(02) 8123 4567',
    email: 'hello@healora.local',
  },
  booking: { autoConfirm: true, cancellationCutoffHours: 4, noShowThreshold: 3, maxDaysAhead: 60 },
  reminders: { hoursBefore: [24, 2] },
  prescriptions: { restrictControlledDownload: true },
};

type SettingKey = keyof ClinicSettings;
const KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

@Injectable()
export class SettingsService {
  private cache: ClinicSettings | null = null;

  constructor(private prisma: PrismaService) {}

  async getAll(): Promise<ClinicSettings> {
    if (this.cache) return this.cache;
    const rows = await this.prisma.setting.findMany({ where: { key: { in: KEYS } } });
    const merged = structuredClone(DEFAULT_SETTINGS) as ClinicSettings;
    for (const row of rows) {
      const key = row.key as SettingKey;
      (merged as any)[key] = { ...(DEFAULT_SETTINGS as any)[key], ...(row.value as object) };
    }
    this.cache = merged;
    return merged;
  }

  async get<K extends SettingKey>(key: K): Promise<ClinicSettings[K]> {
    return (await this.getAll())[key];
  }

  async update(patch: Partial<Record<SettingKey, Record<string, unknown>>>) {
    const current = await this.getAll();
    for (const key of KEYS) {
      if (!patch[key]) continue;
      const allowed = Object.keys(DEFAULT_SETTINGS[key]);
      const clean = Object.fromEntries(Object.entries(patch[key]!).filter(([k]) => allowed.includes(k)));
      const value = { ...current[key], ...clean } as Prisma.InputJsonValue;
      await this.prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    }
    this.cache = null;
    return this.getAll();
  }
}
