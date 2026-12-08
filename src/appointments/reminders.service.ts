import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppointmentStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { formatClinicDateTime } from '../common/time';

/** Sends appointment reminders at the configured intervals (FR-3.6, default 24 h and 2 h before). */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger('Reminders');
  private running = false;

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private settings: SettingsService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async sendDueReminders() {
    if (this.running) return;
    this.running = true;
    try {
      const { hoursBefore } = await this.settings.get('reminders');
      const now = Date.now();
      for (const hours of hoursBefore) {
        const due = await this.prisma.appointment.findMany({
          where: {
            status: AppointmentStatus.CONFIRMED,
            startAt: { gt: new Date(now), lte: new Date(now + hours * 3_600_000) },
          },
          include: { doctor: { include: { user: { select: { lastName: true } } } } },
        });
        for (const appt of due) {
          // Skip a reminder whose moment had already passed when the booking was made.
          if (appt.createdAt.getTime() > appt.startAt.getTime() - hours * 3_600_000) continue;
          await this.notifications.notifyPatient(appt.patientId, {
            type: 'APPOINTMENT_REMINDER',
            title: 'Appointment reminder',
            message: `Reminder: you have an appointment with Dr. ${appt.doctor.user.lastName} on ${formatClinicDateTime(appt.startAt)} (ref ${appt.referenceNo}).`,
            link: '/portal/appointments',
            dedupeKey: `reminder:${appt.id}:${hours}h`,
          });
        }
      }
    } catch (err) {
      this.logger.error(`Reminder run failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
