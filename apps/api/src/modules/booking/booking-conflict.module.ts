import { Module } from '@nestjs/common';
import { BookingConflictGuard } from './booking-conflict-guard';

/** The shared booking conflict rule, imported by every module that writes schedules. */
@Module({
  providers: [BookingConflictGuard],
  exports: [BookingConflictGuard],
})
export class BookingConflictModule {}
