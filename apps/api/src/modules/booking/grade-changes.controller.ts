import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';
import {
  GradeLevel,
  type AcceptGradeChangesPayload,
  type GradeChangeChoice,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { GradeChangesService } from './grade-changes.service';

class GradeChangeItemDto {
  @IsUUID()
  enrollmentId!: string;

  @IsEnum(GradeLevel)
  gradeId!: GradeLevel;

  @IsIn(['new', 'keep'])
  choice!: GradeChangeChoice;
}

class AcceptGradeChangesDto implements AcceptGradeChangesPayload {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => GradeChangeItemDto)
  items!: GradeChangeItemDto[];

  @IsString()
  @Length(8, 160)
  @Matches(/^[A-Za-z0-9:_-]+$/)
  operationKey!: string;
}

/** ADR-043 §5: students whose grade changed, and the price each class should have now. */
@Controller('booking/:orgId/admin/grade-changes')
@UseGuards(AuthGuard)
export class GradeChangesController {
  constructor(private readonly grades: GradeChangesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.grades.list(req.user.id, orgId);
  }

  @Post()
  @HttpCode(200)
  accept(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: AcceptGradeChangesDto,
  ) {
    return this.grades.accept(req.user.id, orgId, body);
  }
}
