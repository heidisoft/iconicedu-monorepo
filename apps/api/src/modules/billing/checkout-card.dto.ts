import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import type { CheckoutCardPayload } from '@iconicedu/shared-types';

class CheckoutAutoReloadDto {
  @IsInt() @Min(0) @Max(100_000_000) thresholdMinor!: number;
  @IsInt() @Min(1) @Max(100_000_000) reloadMinor!: number;
  @IsInt() @Min(1) @Max(100_000_000) weeklyCapMinor!: number;
  @IsString() @Length(1, 1000) consentText!: string;
}

/** What the guardian left ticked for the card they pay with; all optional. */
export class CheckoutCardDto implements CheckoutCardPayload {
  @IsOptional() @IsBoolean() saveCard?: boolean;
  /** The autopay terms the guardian accepted. */
  @IsOptional() @IsString() @Length(1, 1000) autopayConsentText?: string;
  /** Auto-reload amounts with the terms the guardian accepted for them. */
  @IsOptional()
  @ValidateNested()
  @Type(() => CheckoutAutoReloadDto)
  autoReload?: CheckoutAutoReloadDto;
}
