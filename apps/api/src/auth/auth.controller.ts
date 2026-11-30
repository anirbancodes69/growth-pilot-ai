import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  loginRequestSchema,
  registerRequestSchema,
  type LoginRequest,
  type LoginResponse,
  type RegisterRequest,
  type RegisterResponse,
  type SessionResponse,
} from '@growthpilot/contracts';

import { Authenticated, Client, CurrentPrincipal, Public } from '../http/access.js';
import type { ApiRequest } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { AUTH_SETTINGS } from '../tokens.js';
import { AuthService, type ClientInfo, type Principal } from './auth.service.js';
import {
  clearSessionCookies,
  cookieNames,
  readCookie,
  setSessionCookies,
  type CookieResponse,
} from './cookies.js';
import type { AuthSettings } from './settings.js';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
  ) {}

  @Public()
  @Post('register')
  register(
    @Body(new ZodPipe(registerRequestSchema)) body: RegisterRequest,
    @Client() client: ClientInfo,
  ): Promise<RegisterResponse> {
    return this.auth.register(body, client);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginRequestSchema)) body: LoginRequest,
    @Client() client: ClientInfo,
    @Req() request: ApiRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<LoginResponse> {
    const previous = readCookie(request.header('cookie'), cookieNames(this.settings).session);
    const { session, userId, activeTenantId } = await this.auth.login(body, client, previous);
    const csrfToken = setSessionCookies(response, this.settings, session);
    const description = await this.auth.describe({ id: userId, email: body.email }, activeTenantId);
    return { ...description, csrfToken };
  }

  @Authenticated()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<void> {
    await this.auth.logout(principal, client);
    clearSessionCookies(response, this.settings);
  }

  @Authenticated()
  @Get('me')
  me(@CurrentPrincipal() principal: Principal): Promise<SessionResponse> {
    return this.auth.describe(
      { id: principal.userId, email: principal.email },
      principal.activeTenantId,
    );
  }
}
