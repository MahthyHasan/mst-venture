import type { ContactMessageList, ContactRequest } from '@mst/contracts';
import { SEED_ORGANIZATION, type Models } from '@mst/db';
import { DomainError } from '../errors.js';
import { requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';

export class ContactService {
  constructor(
    private readonly models: Pick<Models, 'ContactMessage' | 'Organization'>,
  ) {}

  /** Stores a message from the contact form. Open to visitors. */
  async create(input: ContactRequest): Promise<void> {
    const organization = await this.models.Organization.findOne({
      slug: SEED_ORGANIZATION.slug,
    })
      .select('_id')
      .lean();
    if (!organization) throw new DomainError('NOT_FOUND', 'Not available.');
    await this.models.ContactMessage.create({
      organizationId: organization._id,
      name: input.name,
      email: input.email,
      ...(input.phone && { phone: input.phone }),
      message: input.message,
    });
  }

  async list(principal: Principal): Promise<ContactMessageList> {
    requireScope(principal.roles, 'support.message.read');
    const messages = await this.models.ContactMessage.find()
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return {
      messages: messages.map((m) => ({
        id: String(m._id),
        name: m.name,
        email: m.email,
        phone: m.phone ?? undefined,
        message: m.message,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }
}
