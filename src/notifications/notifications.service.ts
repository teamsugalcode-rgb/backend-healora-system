import { Injectable, Logger } from '@nestjs/common';
import { NotificationChannel, NotificationStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from './mail.service';
import { SmsService } from './sms.service';

export interface NotifyInput {
  type: string;
  title: string;
  /**
   * Must never contain medical details (FR-8.2) — tell the patient to log in instead.
   */
  message: string;
  link?: string;
  /** Prevents sending the same notification twice (e.g. reminders). */
  dedupeKey?: string;
  /** Defaults to in-app + the user's email/SMS preferences. */
  channels?: NotificationChannel[];
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private prisma: PrismaService,
    private mail: MailService,
    private sms: SmsService,
  ) {}

  async notifyUser(userId: string, input: NotifyInput) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status === UserStatus.INACTIVE) return;

    const channels =
      input.channels ??
      ([
        NotificationChannel.IN_APP,
        user.notifyEmail ? NotificationChannel.EMAIL : null,
        user.notifySms ? NotificationChannel.SMS : null,
      ].filter(Boolean) as NotificationChannel[]);

    for (const channel of channels) {
      const dedupeKey = input.dedupeKey ? `${input.dedupeKey}:${channel}` : undefined;
      let record;
      try {
        record = await this.prisma.notification.create({
          data: {
            userId,
            channel,
            type: input.type,
            title: input.title,
            message: input.message,
            link: input.link,
            dedupeKey,
            status: channel === NotificationChannel.IN_APP ? NotificationStatus.SENT : NotificationStatus.PENDING,
            sentAt: channel === NotificationChannel.IN_APP ? new Date() : null,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue; // already sent
        throw err;
      }

      if (channel === NotificationChannel.IN_APP) continue;

      try {
        if (channel === NotificationChannel.EMAIL) {
          await this.mail.send(user.email, `Healora: ${input.title}`, `${input.message}\n\n— Healora`);
        } else {
          await this.sms.send(user.mobile, `Healora: ${input.message}`);
        }
        await this.prisma.notification.update({
          where: { id: record.id },
          data: { status: NotificationStatus.SENT, sentAt: new Date() },
        });
      } catch (err) {
        this.logger.warn(`${channel} to user ${userId} failed: ${(err as Error).message}`);
        await this.prisma.notification.update({
          where: { id: record.id },
          data: { status: NotificationStatus.FAILED, error: (err as Error).message.slice(0, 500) },
        });
      }
    }
  }

  /** Notifies the patient's portal account, if they have one. */
  async notifyPatient(patientId: string, input: NotifyInput) {
    const patient = await this.prisma.patient.findUnique({ where: { id: patientId }, select: { userId: true } });
    if (patient?.userId) await this.notifyUser(patient.userId, input);
  }

  /** In-app alert to every active staff member with the given role(s). */
  async notifyRoles(roles: Role[], input: NotifyInput) {
    const users = await this.prisma.user.findMany({
      where: { role: { in: roles }, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    await Promise.all(
      users.map((u) => this.notifyUser(u.id, { ...input, channels: input.channels ?? [NotificationChannel.IN_APP] })),
    );
  }

  // ---- in-app notification center (FR-8.4) ----

  list(userId: string, unreadOnly = false) {
    return this.prisma.notification.findMany({
      where: { userId, channel: NotificationChannel.IN_APP, readAt: unreadOnly ? null : undefined },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async unreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: { userId, channel: NotificationChannel.IN_APP, readAt: null },
    });
    return { count };
  }

  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId }, data: { readAt: new Date() } });
    return { success: true };
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, channel: NotificationChannel.IN_APP, readAt: null },
      data: { readAt: new Date() },
    });
    return { success: true };
  }
}
