import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from '@iconicedu/api/modules/auth/auth.service';
import { updateRequestContext } from '@iconicedu/api/observability/request-context';

/**
 * Accepts a request only with a *verified* Supabase access token, and exposes
 * the verified user as `req.user`. Services key service-role lookups on
 * `req.user.id`, so it must never come from an unverified decode.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const authHeader: unknown = req.headers['authorization'];
    if (typeof authHeader !== 'string' || !/^bearer /i.test(authHeader)) {
      throw new UnauthorizedException('Missing token');
    }

    const user = await this.authService.verifyToken(authHeader.slice('Bearer '.length));
    if (!user) {
      throw new UnauthorizedException('Invalid token');
    }

    req.user = user;
    updateRequestContext({ authUserId: user.id, userRole: user.role });

    return true;
  }
}
