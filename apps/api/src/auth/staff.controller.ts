import {
  acceptInvitationRequestSchema,
  confirmVerificationRequestSchema,
  inviteStaffRequestSchema,
  locationInputSchema,
  locationUpdateSchema,
  mfaDisableRequestSchema,
  mfaEnableRequestSchema,
  sendVerificationRequestSchema,
  setRolesRequestSchema,
  updateMarketRequestSchema,
  updateOrganizationRequestSchema,
  warehouseInputSchema,
  warehouseUpdateSchema,
  countryCodeSchema,
  type AcceptInvitationRequest,
  type Branch,
  type ConfirmVerificationRequest,
  type CountryCode,
  type InviteStaffRequest,
  type InviteStaffResult,
  type LocationInput,
  type LocationUpdate,
  type MfaDisableRequest,
  type MfaEnableRequest,
  type MfaEnableResult,
  type MfaSetupResult,
  type SendVerificationRequest,
  type SetRolesRequest,
  type Setup,
  type StaffMember,
  type Team,
  type UpdateMarketRequest,
  type UpdateOrganizationRequest,
  type Warehouse,
  type WarehouseInput,
  type WarehouseUpdate,
} from '@mst/contracts';
import {
  MfaService,
  SetupService,
  StaffService,
  VerificationService,
  type Principal,
} from '@mst/domain';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { RateLimit } from '../security/rate-limit.js';
import { CurrentPrincipal, Public } from './decorators.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const noStore = () => Header('Cache-Control', 'no-store');

/** Two-step sign-in for the signed-in account. */
@Controller('auth/mfa')
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Post('setup')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'mfa-setup-ip', limit: 20, windowSeconds: 3600 })
  @noStore()
  setup(@CurrentPrincipal() principal: Principal): Promise<MfaSetupResult> {
    return this.mfa.begin(principal);
  }

  @Post('enable')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'mfa-enable-ip', limit: 20, windowSeconds: 900 })
  @noStore()
  enable(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: mfaEnableRequestSchema }) body: MfaEnableRequest,
  ): Promise<MfaEnableResult> {
    return this.mfa.enable(principal, body.code);
  }

  @Post('disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ name: 'mfa-disable-ip', limit: 10, windowSeconds: 900 })
  disable(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: mfaDisableRequestSchema }) body: MfaDisableRequest,
  ): Promise<void> {
    return this.mfa.disable(principal, body);
  }
}

/** Confirming the email address or phone number of the signed-in account. */
@Controller('account/verify')
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Post('send')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'verify-send-ip', limit: 10, windowSeconds: 3600 })
  @noStore()
  send(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: sendVerificationRequestSchema })
    body: SendVerificationRequest,
  ) {
    return this.verification.send(principal, body);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ name: 'verify-confirm-ip', limit: 30, windowSeconds: 900 })
  confirm(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: confirmVerificationRequestSchema })
    body: ConfirmVerificationRequest,
  ): Promise<void> {
    return this.verification.confirm(principal, body);
  }
}

/** Accepting an invitation needs no account yet, only the link. */
@Public()
@Controller('auth/invitations')
export class InvitationController {
  constructor(private readonly staff: StaffService) {}

  @Post('accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ name: 'invite-accept-ip', limit: 20, windowSeconds: 3600 })
  accept(
    @Body({ schema: acceptInvitationRequestSchema })
    body: AcceptInvitationRequest,
  ): Promise<void> {
    return this.staff.accept(body);
  }
}

/** Who has staff access, and how. */
@Controller('staff/team')
export class TeamController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @noStore()
  team(@CurrentPrincipal() principal: Principal): Promise<Team> {
    return this.staff.team(principal);
  }

  @Post('invitations')
  @RateLimit({ name: 'invite-ip', limit: 30, windowSeconds: 3600 })
  @noStore()
  invite(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: inviteStaffRequestSchema }) body: InviteStaffRequest,
  ): Promise<InviteStaffResult> {
    return this.staff.invite(principal, body);
  }

  @Post('invitations/:id/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) invitationId: string,
  ): Promise<void> {
    return this.staff.revokeInvitation(principal, invitationId);
  }

  @Post('members/:id/suspend')
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) userId: string,
  ): Promise<StaffMember> {
    return this.staff.suspend(principal, userId);
  }

  @Post('members/:id/activate')
  @HttpCode(HttpStatus.OK)
  activate(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) userId: string,
  ): Promise<StaffMember> {
    return this.staff.activate(principal, userId);
  }

  @Post('members/:id/roles')
  @HttpCode(HttpStatus.OK)
  setRoles(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) userId: string,
    @Body({ schema: setRolesRequestSchema }) body: SetRolesRequest,
  ): Promise<StaffMember> {
    return this.staff.setRoles(principal, userId, body.roles);
  }
}

/** The organization, markets, branches and warehouses. */
@Controller('staff/setup')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Get()
  overview(@CurrentPrincipal() principal: Principal): Promise<Setup> {
    return this.setup.overview(principal);
  }

  @Post('organization')
  @HttpCode(HttpStatus.NO_CONTENT)
  organization(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: updateOrganizationRequestSchema })
    body: UpdateOrganizationRequest,
  ): Promise<void> {
    return this.setup.updateOrganization(principal, body);
  }

  @Post('markets/:country')
  @HttpCode(HttpStatus.NO_CONTENT)
  market(
    @CurrentPrincipal() principal: Principal,
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Body({ schema: updateMarketRequestSchema }) body: UpdateMarketRequest,
  ): Promise<void> {
    return this.setup.updateMarket(principal, country, body);
  }

  @Post('branches')
  createBranch(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: locationInputSchema }) body: LocationInput,
  ): Promise<Branch> {
    return this.setup.createBranch(principal, body);
  }

  @Post('branches/:id')
  @HttpCode(HttpStatus.OK)
  updateBranch(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) branchId: string,
    @Body({ schema: locationUpdateSchema }) body: LocationUpdate,
  ): Promise<Branch> {
    return this.setup.updateBranch(principal, branchId, body);
  }

  @Post('warehouses')
  createWarehouse(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: warehouseInputSchema }) body: WarehouseInput,
  ): Promise<Warehouse> {
    return this.setup.createWarehouse(principal, body);
  }

  @Post('warehouses/:id')
  @HttpCode(HttpStatus.OK)
  updateWarehouse(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) warehouseId: string,
    @Body({ schema: warehouseUpdateSchema }) body: WarehouseUpdate,
  ): Promise<Warehouse> {
    return this.setup.updateWarehouse(principal, warehouseId, body);
  }
}
