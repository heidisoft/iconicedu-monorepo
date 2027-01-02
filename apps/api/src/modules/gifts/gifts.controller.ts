import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  CHECKOUT_UIS,
  GIFT_CARD_DESIGNS,
  type CheckoutUi,
  type GiftCardDesign,
  type MarkGiftsPassedOnPayload,
  type SaveGiftMomentPayload,
  type SendTutorGiftPayload,
  type ThankTutorGiftPayload,
  type UpdateGiftSettingsPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { AddOnGuard, RequiresAddOn } from '@iconicedu/api/lib/org/add-ons';
import { GiftsService } from './gifts.service';

class SendTutorGiftDto implements SendTutorGiftPayload {
  @IsUUID() tutorProfileId!: string;
  @IsOptional() @IsUUID() learnerProfileId?: string;
  @IsInt() @Min(1) @Max(100_000_000) giftMinor!: number;
  @IsIn(GIFT_CARD_DESIGNS) cardDesign!: GiftCardDesign;
  @IsOptional() @IsString() @Length(0, 1000) message?: string;
  @IsString() @Length(1, 200) operationKey!: string;
  @IsOptional() @IsIn(CHECKOUT_UIS) ui?: CheckoutUi;
  @IsOptional() @IsString() @Length(1, 300) returnUrl?: string;
}

class ThankTutorGiftDto implements ThankTutorGiftPayload {
  @IsString() @Length(1, 1000) @Matches(/\S/) note!: string;
}

class UpdateGiftSettingsDto implements UpdateGiftSettingsPayload {
  @IsBoolean() enabled!: boolean;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  presetAmountsMinor!: number[];
  @IsInt() @Min(1) minAmountMinor!: number;
  @IsInt() @Min(1) maxAmountMinor!: number;
}

class SaveGiftMomentDto implements SaveGiftMomentPayload {
  @IsString() @Length(1, 80) @Matches(/\S/) title!: string;
  @IsOptional() @IsString() @Length(0, 280) prompt?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) startsOn!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) endsOn!: string;
}

class MarkGiftsPassedOnDto implements MarkGiftsPassedOnPayload {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  giftIds!: string[];
  @IsOptional() @IsUUID() payoutId?: string;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

/**
 * ADR-033: families send tutors gifts; tutors thank them; staff pass gifts on with pay.
 * The Tutor gifts add-on (ADR-040 §8): every route answers 404 while it is off.
 */
@Controller('gifts/:orgId')
@UseGuards(AuthGuard, AddOnGuard)
@RequiresAddOn('tutor_gifts')
export class GiftsController {
  constructor(private readonly gifts: GiftsService) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  options(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.gifts.options(req.user.id, orgId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  send(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SendTutorGiftDto,
  ) {
    return this.gifts.send(req.user.id, orgId, body);
  }

  @Get('checkouts/:sessionId')
  @Header('Cache-Control', 'no-store')
  checkoutState(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('sessionId') sessionId: string,
  ) {
    return this.gifts.checkoutState(req.user.id, orgId, sessionId);
  }

  @Get('sent')
  @Header('Cache-Control', 'no-store')
  sent(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.gifts.sent(req.user.id, orgId);
  }

  @Get('received')
  @Header('Cache-Control', 'no-store')
  received(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.gifts.received(req.user.id, orgId);
  }

  @Post('received/:giftId/thank-you')
  @Header('Cache-Control', 'no-store')
  thank(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('giftId', ParseUUIDPipe) giftId: string,
    @Body() body: ThankTutorGiftDto,
  ) {
    return this.gifts.thank(req.user.id, orgId, giftId, body.note);
  }

  @Get('admin')
  @Header('Cache-Control', 'no-store')
  admin(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.gifts.admin(req.user.id, orgId);
  }

  @Put('admin/settings')
  @Header('Cache-Control', 'no-store')
  updateSettings(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: UpdateGiftSettingsDto,
  ) {
    return this.gifts.updateSettings(req.user.id, orgId, body);
  }

  @Post('admin/moments')
  @Header('Cache-Control', 'no-store')
  saveMoment(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SaveGiftMomentDto,
  ) {
    return this.gifts.saveMoment(req.user.id, orgId, body);
  }

  @Delete('admin/moments/:momentId')
  @Header('Cache-Control', 'no-store')
  removeMoment(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('momentId', ParseUUIDPipe) momentId: string,
  ) {
    return this.gifts.removeMoment(req.user.id, orgId, momentId);
  }

  @Get('admin/to-pass-on')
  @Header('Cache-Control', 'no-store')
  toPassOn(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.gifts.toPassOn(req.user.id, orgId);
  }

  @Post('admin/passed-on')
  @Header('Cache-Control', 'no-store')
  markPassedOn(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: MarkGiftsPassedOnDto,
  ) {
    return this.gifts.markPassedOn(req.user.id, orgId, body);
  }
}
