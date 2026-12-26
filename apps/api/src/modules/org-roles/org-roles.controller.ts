import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  CUSTOM_ROLE_PERMISSION_KEYS,
  isEditableBuiltinRoleKey,
  type CustomRolePermissionKey,
  type EditableBuiltinRoleKey,
  type RoleKey,
} from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { OrgRolesService } from './org-roles.service';

const ROLE_KEYS: RoleKey[] = ['owner', 'admin', 'staff', 'educator', 'guardian', 'child'];

class CustomRoleDto {
  @IsString()
  @Length(1, 60)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  description?: string | null;

  @IsArray()
  @ArrayMaxSize(CUSTOM_ROLE_PERMISSION_KEYS.length)
  @IsIn(CUSTOM_ROLE_PERMISSION_KEYS, { each: true })
  permissions!: CustomRolePermissionKey[];
}

class BuiltinRolePermissionsDto {
  @IsArray()
  @ArrayMaxSize(CUSTOM_ROLE_PERMISSION_KEYS.length)
  @IsIn(CUSTOM_ROLE_PERMISSION_KEYS, { each: true })
  permissions!: CustomRolePermissionKey[];
}

class MemberCustomRoleDto {
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  customRoleId!: string | null;
}

class PrimaryOwnerDto {
  @IsUUID()
  accountId!: string;
}

function roleKey(value: string): RoleKey {
  if (!(ROLE_KEYS as string[]).includes(value))
    throw new BadRequestException('Unknown role');
  return value as RoleKey;
}

function builtinRoleKey(value: string): EditableBuiltinRoleKey {
  if (!isEditableBuiltinRoleKey(value)) {
    throw new BadRequestException('Only the Admin and Staff roles can be changed');
  }
  return value;
}

/** The caller's own roles and permissions: any org member may ask. */
@Controller('org-access/:orgId')
@UseGuards(AuthGuard)
export class OrgAccessController {
  constructor(private readonly roles: OrgRolesService) {}

  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.roles.me(req.user.id, orgId);
  }
}

/**
 * The caller's own roles and permissions, by the workspace's URL slug: what the web
 * middleware checks before rendering an admin page. Any org member may ask.
 */
@Controller('org-access/slug/:orgSlug')
@UseGuards(AuthGuard)
export class OrgAccessBySlugController {
  constructor(private readonly roles: OrgRolesService) {}

  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@Req() req: AuthenticatedRequest, @Param('orgSlug') orgSlug: string) {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/i.test(orgSlug)) {
      throw new BadRequestException('Unknown organization');
    }
    return this.roles.meBySlug(req.user.id, orgSlug);
  }
}

/** Roles & permissions management (`roles.manage`). */
@Controller('org-roles/:orgId')
@UseGuards(AuthGuard)
export class OrgRolesController {
  constructor(private readonly roles: OrgRolesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.roles.overview(req.user.id, orgId);
  }

  /** Where each of one person's permissions comes from: role or team (ADR-037). */
  @Get('members/:accountId/access')
  @Header('Cache-Control', 'no-store')
  memberAccess(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.roles.memberAccess(req.user.id, orgId, accountId);
  }

  @Put('members/:accountId/roles/:roleKey')
  assignRole(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Param('roleKey') role: string,
  ) {
    return this.roles.assignRole(req.user.id, orgId, accountId, roleKey(role));
  }

  @Delete('members/:accountId/roles/:roleKey')
  removeRole(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Param('roleKey') role: string,
  ) {
    return this.roles.removeRole(req.user.id, orgId, accountId, roleKey(role));
  }

  @Put('members/:accountId/custom-role')
  setMemberCustomRole(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: MemberCustomRoleDto,
  ) {
    return this.roles.setMemberCustomRole(
      req.user.id,
      orgId,
      accountId,
      body.customRoleId,
    );
  }

  @Post('custom-roles')
  createCustomRole(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: CustomRoleDto,
  ) {
    return this.roles.createCustomRole(req.user.id, orgId, body);
  }

  @Patch('custom-roles/:roleId')
  updateCustomRole(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() body: CustomRoleDto,
  ) {
    return this.roles.updateCustomRole(req.user.id, orgId, roleId, body);
  }

  @Delete('custom-roles/:roleId')
  deleteCustomRole(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
  ) {
    return this.roles.deleteCustomRole(req.user.id, orgId, roleId);
  }

  @Put('builtin-roles/:roleKey')
  setBuiltinRolePermissions(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('roleKey') role: string,
    @Body() body: BuiltinRolePermissionsDto,
  ) {
    return this.roles.setBuiltinRolePermissions(
      req.user.id,
      orgId,
      builtinRoleKey(role),
      body.permissions,
    );
  }

  @Delete('builtin-roles/:roleKey')
  resetBuiltinRolePermissions(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('roleKey') role: string,
  ) {
    return this.roles.resetBuiltinRolePermissions(
      req.user.id,
      orgId,
      builtinRoleKey(role),
    );
  }

  @Put('primary-owner')
  transferPrimaryOwner(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PrimaryOwnerDto,
  ) {
    return this.roles.transferPrimaryOwner(req.user.id, orgId, body.accountId);
  }
}
