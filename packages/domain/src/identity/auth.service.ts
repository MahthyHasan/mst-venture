import {
  emailSchema,
  phoneSchema,
  type AuthResult,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@mst/contracts';
import { SEED_ORGANIZATION, type Models } from '@mst/db';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { toRoles, type SessionService } from './session.service.js';

interface UserRecord {
  _id: { toString(): string };
  name: string;
  email?: string | null;
  phone?: string | null;
  roles?: { role: string; countryCode?: string | null }[] | null;
}

function toUser(record: UserRecord): User {
  return {
    id: record._id.toString(),
    name: record.name,
    email: record.email ?? undefined,
    phone: record.phone ?? undefined,
    roles: toRoles(record.roles),
  };
}

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

// One message for every failure, so it does not reveal which accounts exist.
const badCredentials = () =>
  new DomainError(
    'UNAUTHENTICATED',
    'The email, phone number or password is not correct.',
  );

export class AuthService {
  constructor(
    private readonly models: Pick<Models, 'Organization' | 'User'>,
    private readonly sessions: SessionService,
    private readonly audit?: AuditService,
  ) {}

  /** Creates a customer account. Input must already match the contract. */
  async register(
    input: RegisterRequest,
    userAgent?: string,
  ): Promise<AuthResult> {
    const organizationId = await this.organizationId();
    const passwordHash = await hashPassword(input.password);

    let user;
    try {
      user = await this.models.User.create({
        organizationId,
        name: input.name,
        // An absent field must not be stored as null.
        ...(input.email && { email: input.email }),
        ...(input.phone && { phone: input.phone }),
        passwordHash,
      });
    } catch (error) {
      // The unique index decides, even for simultaneous requests.
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'An account with this email or phone number already exists.',
        );
      }
      throw error;
    }

    await this.audit?.record({
      organizationId,
      actorUserId: user._id.toString(),
      action: 'auth.registered',
      targetType: 'user',
      targetId: user._id.toString(),
      summary: 'Account created',
    });
    return {
      user: toUser(user),
      tokens: await this.sessions.start(
        { userId: user._id.toString(), organizationId },
        userAgent,
      ),
    };
  }

  async login(input: LoginRequest, userAgent?: string): Promise<AuthResult> {
    const organizationId = await this.organizationId();
    const filter = this.identifierFilter(input.identifier);
    const user = filter
      ? await this.models.User.findOne({ organizationId, ...filter }).select(
          '+passwordHash',
        )
      : null;

    const correct = await verifyPassword(user?.passwordHash, input.password);
    if (!user || !correct || user.status !== 'active') {
      if (user) {
        // Not awaited: the answer must take the same time for every account.
        void this.audit
          ?.record({
            organizationId,
            actorUserId: user._id.toString(),
            action: 'auth.sign_in_failed',
            targetType: 'user',
            targetId: user._id.toString(),
            summary:
              user.status !== 'active'
                ? 'Sign-in refused: account suspended'
                : 'Sign-in refused: wrong password',
          })
          .catch(() => undefined);
      }
      throw badCredentials();
    }

    await this.audit?.record({
      organizationId,
      actorUserId: user._id.toString(),
      action: 'auth.signed_in',
      targetType: 'user',
      targetId: user._id.toString(),
      summary: 'Signed in',
    });
    return {
      user: toUser(user),
      tokens: await this.sessions.start(
        { userId: user._id.toString(), organizationId },
        userAgent,
      ),
    };
  }

  async profile(userId: string): Promise<User> {
    const user = await this.models.User.findById(userId).lean();
    if (!user) throw new DomainError('NOT_FOUND', 'Account not found.');
    return toUser(user);
  }

  private identifierFilter(identifier: string) {
    if (identifier.includes('@')) {
      const email = emailSchema.safeParse(identifier);
      return email.success ? { email: email.data } : undefined;
    }
    const phone = phoneSchema.safeParse(identifier);
    return phone.success ? { phone: phone.data } : undefined;
  }

  private async organizationId(): Promise<string> {
    const organization = await this.models.Organization.exists({
      slug: SEED_ORGANIZATION.slug,
    });
    if (!organization) {
      throw new Error('The organization is missing. Run `pnpm db:seed`.');
    }
    return organization._id.toString();
  }
}
