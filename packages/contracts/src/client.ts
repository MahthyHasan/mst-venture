import type { z } from 'zod';
import type {
  AddressInput,
  ContactRequest,
  ForgotPasswordRequest,
  ResetPasswordRequest,
  VerifyResetCodeRequest,
} from './account.js';
import type { LoginRequest, RegisterRequest } from './auth.js';
import type {
  AdvanceRequest,
  CheckoutRequest,
  CompleteDeliveryRequest,
  FailDeliveryRequest,
  CreateProductRequest,
  UpdateProductRequest,
  QuoteRequest,
  StockUpdateRequest,
} from './commerce.js';
import type { CountryCode } from './markets.js';
import type {
  AcceptInvitationRequest,
  ConfirmVerificationRequest,
  InviteStaffRequest,
  LocationInput,
  LocationUpdate,
  MfaDisableRequest,
  MfaEnableRequest,
  SendVerificationRequest,
  SetRolesRequest,
  UpdateMarketRequest,
  UpdateOrganizationRequest,
  WarehouseInput,
  WarehouseUpdate,
} from './staff.js';
import type {
  BrandInput,
  BrandUpdate,
  CategoryInput,
  CategoryUpdate,
  TaxCategoryInput,
  TaxRateInput,
} from './taxonomy.js';
import type {
  ContextRequest,
  Coordinates,
  ZoneInput,
  ZoneUpdate,
} from './geo.js';
import type { ImportRequest, SearchQuery } from './catalog-tools.js';
import type {
  AdjustmentDecision,
  AdjustmentRequest,
  OutboxStatus,
  PurchaseOrderInput,
  ReceiptInput,
  SupplierInput,
  SupplierUpdate,
  TransferRequest,
} from './inventory.js';
import type {
  CartMerge,
  CartPut,
  CartReviewRequest,
  CouponInput,
  CouponUpdate,
} from './storefront.js';
import type {
  PaymentFilter,
  PaymentReject,
  ReconciliationRun,
  RefundDecision,
  RefundRequest,
} from './payments.js';
import type {
  AssignPickerRequest,
  MeasureRequest,
  PackRequest,
  PickRequest,
  ShortRequest,
  SubstituteRequest,
} from './fulfilment.js';
import type {
  AvailabilityRequest,
  DriverProfileInput,
  FallbackDecision,
  HandoverRequest,
  InspectReturn,
  LocationBatch,
  PushSubscriptionInput,
  ReceiveHandover,
  RescheduleRequest,
  ReturnRequest,
  ShiftInput,
  ShiftStart,
  SyncRequest,
  VehicleInput,
  VehicleUpdate,
} from './delivery.js';
import { apiErrorSchema } from './errors.js';
import { API_BASE_PATH, apiRoutes, type RouteContract } from './routes.js';

export interface ApiClientOptions {
  /** Address of the API without a path, such as http://localhost:4000. */
  baseUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Returns the current access token for routes that need one. */
  getAccessToken?: () => string | undefined | Promise<string | undefined>;
}

/** A request that did not produce a usable response. */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';

  constructor(
    /** The API error code, or NETWORK_ERROR or INVALID_RESPONSE. */
    readonly code: string,
    message: string,
    readonly status?: number,
    readonly requestId?: string,
    readonly details?: string[],
  ) {
    super(message);
  }
}

type Routes = typeof apiRoutes;
type SuccessOf<Responses> = Responses extends {
  200: { schema: infer Schema extends z.ZodType };
}
  ? z.output<Schema>
  : Responses extends { 201: { schema: infer Schema extends z.ZodType } }
    ? z.output<Schema>
    : Responses extends { 202: { schema: infer Schema extends z.ZodType } }
      ? z.output<Schema>
      : void;
type ResponseOf<Name extends keyof Routes> = SuccessOf<
  Routes[Name]['responses']
>;

export function createApiClient(options: ApiClientOptions) {
  const send = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  async function request<Name extends keyof Routes>(
    name: Name,
    input: {
      body?: unknown;
      form?: FormData;
      params?: Record<string, string>;
      query?: Record<string, string>;
    } = {},
  ): Promise<ResponseOf<Name>> {
    const route: RouteContract = apiRoutes[name];
    const path = route.path.replace(/\{(\w+)\}/g, (_, key: string) =>
      encodeURIComponent(input.params?.[key] ?? ''),
    );
    const headers: Record<string, string> = { accept: 'application/json' };
    if (input.body !== undefined) headers['content-type'] = 'application/json';
    if (route.access === 'bearer') {
      const token = await options.getAccessToken?.();
      if (token) headers.authorization = `Bearer ${token}`;
    }

    let response: Response;
    try {
      const search = input.query
        ? `?${new URLSearchParams(input.query).toString()}`
        : '';
      response = await send(`${base}${API_BASE_PATH}${path}${search}`, {
        method: route.method.toUpperCase(),
        headers,
        // A form sets its own content type, including the part boundary.
        body:
          input.form ??
          (input.body === undefined ? undefined : JSON.stringify(input.body)),
        cache: 'no-store',
        // A photo or file takes longer than a short request on a weak connection.
        signal: AbortSignal.timeout(
          options.timeoutMs ?? (input.form ? 60_000 : 5_000),
        ),
      });
    } catch {
      throw new ApiRequestError('NETWORK_ERROR', 'The API cannot be reached.');
    }

    const expected = route.responses[response.status];
    if (expected && !expected.schema) return undefined as ResponseOf<Name>;

    const body: unknown = await response.json().catch(() => undefined);
    if (expected?.schema) {
      const parsed = expected.schema.safeParse(body);
      if (parsed.success) return parsed.data as ResponseOf<Name>;
    }

    const failure = apiErrorSchema.safeParse(body);
    if (!response.ok && failure.success) {
      const { code, message, requestId, details } = failure.data.error;
      throw new ApiRequestError(
        code,
        message,
        response.status,
        requestId,
        details,
      );
    }
    throw new ApiRequestError(
      'INVALID_RESPONSE',
      'The API sent an unexpected response.',
      response.status,
    );
  }

  return {
    healthLive: () => request('healthLive'),
    /** Resolves for a 503 too; read `status` in the report. */
    health: () => request('health'),
    markets: () => request('markets'),
    register: (body: RegisterRequest) => request('register', { body }),
    login: (body: LoginRequest) => request('login', { body }),
    refresh: (refreshToken: string) =>
      request('refresh', { body: { refreshToken } }),
    logout: () => request('logout'),
    logoutAll: () => request('logoutAll'),
    me: () => request('me'),
    sessions: () => request('sessions'),
    revokeSession: (id: string) => request('revokeSession', { params: { id } }),
    areas: (country: CountryCode) => request('areas', { params: { country } }),
    products: (country: CountryCode) =>
      request('products', { params: { country } }),
    myCart: (country: CountryCode) =>
      request('myCart', { params: { country } }),
    saveCart: (country: CountryCode, body: CartPut) =>
      request('saveCart', { params: { country }, body }),
    mergeCart: (country: CountryCode, body: CartMerge) =>
      request('mergeCart', { params: { country }, body }),
    reviewCart: (country: CountryCode, body: CartReviewRequest) =>
      request('reviewCart', { params: { country }, body }),
    coupons: () => request('coupons'),
    createCoupon: (body: CouponInput) => request('createCoupon', { body }),
    updateCoupon: (id: string, body: CouponUpdate) =>
      request('updateCoupon', { params: { id }, body }),
    fulfilmentQueue: () => request('fulfilmentQueue'),
    claimPickList: (id: string) => request('claimPickList', { params: { id } }),
    pickList: (id: string) => request('pickList', { params: { id } }),
    assignPicker: (id: string, body: AssignPickerRequest) =>
      request('assignPicker', { params: { id }, body }),
    pickItem: (id: string, body: PickRequest) =>
      request('pickItem', { params: { id }, body }),
    reportShort: (id: string, body: ShortRequest) =>
      request('reportShort', { params: { id }, body }),
    measureWeight: (id: string, body: MeasureRequest) =>
      request('measureWeight', { params: { id }, body }),
    proposeSubstitute: (id: string, body: SubstituteRequest) =>
      request('proposeSubstitute', { params: { id }, body }),
    packOrder: (id: string, body: PackRequest) =>
      request('packOrder', { params: { id }, body }),
    parcelLabels: (id: string) => request('parcelLabels', { params: { id } }),
    approveSubstitution: (id: string, productId: string) =>
      request('approveSubstitution', { params: { id, productId } }),
    rejectSubstitution: (id: string, productId: string) =>
      request('rejectSubstitution', { params: { id, productId } }),
    payOrder: (id: string) => request('payOrder', { params: { id } }),
    uploadPaymentProof: (id: string, file: Blob) => {
      const form = new FormData();
      form.append('file', file);
      return request('uploadPaymentProof', { params: { id }, form });
    },
    mockPayment: (ref: string) => request('mockPayment', { params: { ref } }),
    completeMockPayment: (ref: string, outcome: 'success' | 'failure') =>
      request('completeMockPayment', { params: { ref, outcome } }),
    payments: (filter: PaymentFilter['filter'] = 'attention') =>
      request('payments', { query: { filter } }),
    paymentProof: (id: string) => request('paymentProof', { params: { id } }),
    verifyPayment: (id: string) => request('verifyPayment', { params: { id } }),
    rejectPayment: (id: string, body: PaymentReject) =>
      request('rejectPayment', { params: { id }, body }),
    refunds: () => request('refunds'),
    requestRefund: (orderId: string, body: RefundRequest) =>
      request('requestRefund', { params: { id: orderId }, body }),
    approveRefund: (id: string, body: RefundDecision = {}) =>
      request('approveRefund', { params: { id }, body }),
    rejectRefund: (id: string, body: RefundDecision = {}) =>
      request('rejectRefund', { params: { id }, body }),
    reconciliationReports: () => request('reconciliationReports'),
    runReconciliation: (body: ReconciliationRun) =>
      request('runReconciliation', { body }),
    quote: (country: CountryCode, body: QuoteRequest) =>
      request('quote', { params: { country }, body }),
    checkout: (body: CheckoutRequest) => request('checkout', { body }),
    myOrders: () => request('myOrders'),
    cancelOrder: (id: string) => request('cancelOrder', { params: { id } }),
    staffOrders: () => request('staffOrders'),
    advanceOrder: (id: string, to: AdvanceRequest['to']) =>
      request('advanceOrder', { params: { id }, body: { to } }),
    assignDriver: (id: string, driverId: string) =>
      request('assignDriver', { params: { id }, body: { driverId } }),
    redispatchOrder: (id: string) =>
      request('redispatchOrder', { params: { id } }),
    drivers: () => request('drivers'),
    stock: () => request('stock'),
    updateStock: (id: string, body: StockUpdateRequest) =>
      request('updateStock', { params: { id }, body }),
    audit: () => request('audit'),
    addresses: () => request('addresses'),
    createAddress: (body: AddressInput) => request('createAddress', { body }),
    updateAddress: (id: string, body: AddressInput) =>
      request('updateAddress', { params: { id }, body }),
    deleteAddress: (id: string) => request('deleteAddress', { params: { id } }),
    contact: (body: ContactRequest) => request('contact', { body }),
    messages: () => request('messages'),
    forgotPassword: (body: ForgotPasswordRequest) =>
      request('forgotPassword', { body }),
    verifyResetCode: (body: VerifyResetCodeRequest) =>
      request('verifyResetCode', { body }),
    resetPassword: (body: ResetPasswordRequest) =>
      request('resetPassword', { body }),
    createProduct: (body: CreateProductRequest) =>
      request('createProduct', { body }),
    updateProduct: (id: string, body: UpdateProductRequest) =>
      request('updateProduct', { params: { id }, body }),
    uploadProductImage: (id: string, file: Blob) => {
      const form = new FormData();
      form.append('file', file);
      return request('uploadProductImage', { params: { id }, form });
    },
    mfaSetup: () => request('mfaSetup'),
    mfaEnable: (body: MfaEnableRequest) => request('mfaEnable', { body }),
    mfaDisable: (body: MfaDisableRequest) => request('mfaDisable', { body }),
    sendVerification: (body: SendVerificationRequest) =>
      request('sendVerification', { body }),
    confirmVerification: (body: ConfirmVerificationRequest) =>
      request('confirmVerification', { body }),
    acceptInvitation: (body: AcceptInvitationRequest) =>
      request('acceptInvitation', { body }),
    team: () => request('team'),
    inviteStaff: (body: InviteStaffRequest) => request('inviteStaff', { body }),
    revokeInvitation: (id: string) =>
      request('revokeInvitation', { params: { id } }),
    suspendStaff: (id: string) => request('suspendStaff', { params: { id } }),
    activateStaff: (id: string) => request('activateStaff', { params: { id } }),
    setStaffRoles: (id: string, body: SetRolesRequest) =>
      request('setStaffRoles', { params: { id }, body }),
    setup: () => request('setup'),
    updateOrganization: (body: UpdateOrganizationRequest) =>
      request('updateOrganization', { body }),
    updateMarket: (country: CountryCode, body: UpdateMarketRequest) =>
      request('updateMarket', { params: { country }, body }),
    createBranch: (body: LocationInput) => request('createBranch', { body }),
    updateBranch: (id: string, body: LocationUpdate) =>
      request('updateBranch', { params: { id }, body }),
    createWarehouse: (body: WarehouseInput) =>
      request('createWarehouse', { body }),
    updateWarehouse: (id: string, body: WarehouseUpdate) =>
      request('updateWarehouse', { params: { id }, body }),
    categories: (country: CountryCode) =>
      request('categories', { params: { country } }),
    taxonomy: () => request('taxonomy'),
    createCategory: (body: CategoryInput) =>
      request('createCategory', { body }),
    updateCategory: (id: string, body: CategoryUpdate) =>
      request('updateCategory', { params: { id }, body }),
    createBrand: (body: BrandInput) => request('createBrand', { body }),
    updateBrand: (id: string, body: BrandUpdate) =>
      request('updateBrand', { params: { id }, body }),
    createTaxCategory: (body: TaxCategoryInput) =>
      request('createTaxCategory', { body }),
    setTaxRate: (body: TaxRateInput) => request('setTaxRate', { body }),
    priceHistory: (id: string) => request('priceHistory', { params: { id } }),
    missingTranslations: () => request('missingTranslations'),
    places: (country: CountryCode, query: string) =>
      request('places', { params: { country }, query: { q: query } }),
    shoppingContext: (body: ContextRequest) =>
      request('shoppingContext', { body }),
    slots: (country: CountryCode, location: Coordinates) =>
      request('slots', { params: { country }, body: { location } }),
    zones: () => request('zones'),
    createZone: (body: ZoneInput) => request('createZone', { body }),
    updateZone: (id: string, body: ZoneUpdate) =>
      request('updateZone', { params: { id }, body }),
    searchProducts: (country: CountryCode, query: SearchQuery) =>
      request('searchProducts', {
        params: { country },
        query: Object.fromEntries(
          Object.entries(query)
            .filter(([, value]) => value !== undefined && value !== '')
            .map(([key, value]) => [key, String(value)]),
        ),
      }),
    importProducts: (body: ImportRequest) =>
      request('importProducts', { body }),
    addMarketOffer: (
      id: string,
      body: CreateProductRequest['markets'][number],
    ) => request('addMarketOffer', { params: { id }, body }),
    inventoryStock: () => request('inventoryStock'),
    adjustments: () => request('adjustments'),
    requestAdjustment: (body: AdjustmentRequest) =>
      request('requestAdjustment', { body }),
    approveAdjustment: (id: string, body: AdjustmentDecision = {}) =>
      request('approveAdjustment', { params: { id }, body }),
    rejectAdjustment: (id: string, body: AdjustmentDecision = {}) =>
      request('rejectAdjustment', { params: { id }, body }),
    transfers: () => request('transfers'),
    createTransfer: (body: TransferRequest) =>
      request('createTransfer', { body }),
    receiveTransfer: (id: string) =>
      request('receiveTransfer', { params: { id } }),
    cancelTransfer: (id: string) =>
      request('cancelTransfer', { params: { id } }),
    suppliers: () => request('suppliers'),
    createSupplier: (body: SupplierInput) =>
      request('createSupplier', { body }),
    updateSupplier: (id: string, body: SupplierUpdate) =>
      request('updateSupplier', { params: { id }, body }),
    purchaseOrders: () => request('purchaseOrders'),
    createPurchaseOrder: (body: PurchaseOrderInput) =>
      request('createPurchaseOrder', { body }),
    approvePurchaseOrder: (id: string) =>
      request('approvePurchaseOrder', { params: { id } }),
    cancelPurchaseOrder: (id: string) =>
      request('cancelPurchaseOrder', { params: { id } }),
    receiveGoods: (id: string, body: ReceiptInput) =>
      request('receiveGoods', { params: { id }, body }),
    goodsReceipts: (id: string) => request('goodsReceipts', { params: { id } }),
    stockAlerts: () => request('stockAlerts'),
    outboxEvents: (status: OutboxStatus = 'failed') =>
      request('outboxEvents', { query: { status } }),
    retryOutboxEvent: (id: string) =>
      request('retryOutboxEvent', { params: { id } }),
    reconciliation: () => request('reconciliation'),
    driverJobs: () => request('driverJobs'),
    startDelivery: (id: string) => request('startDelivery', { params: { id } }),
    completeDelivery: (id: string, body: CompleteDeliveryRequest) =>
      request('completeDelivery', { params: { id }, body }),
    failDelivery: (id: string, body: FailDeliveryRequest) =>
      request('failDelivery', { params: { id }, body }),
    deliveryBoard: () => request('deliveryBoard'),
    createVehicle: (body: VehicleInput) => request('createVehicle', { body }),
    updateVehicle: (id: string, body: VehicleUpdate) =>
      request('updateVehicle', { params: { id }, body }),
    saveDriverProfile: (id: string, body: DriverProfileInput) =>
      request('saveDriverProfile', { params: { id }, body }),
    createShift: (body: ShiftInput) => request('createShift', { body }),
    cancelShift: (id: string) => request('cancelShift', { params: { id } }),
    endShiftForDriver: (id: string) =>
      request('endShiftForDriver', { params: { id } }),
    unassignDriver: (id: string) =>
      request('unassignDriver', { params: { id } }),
    rescheduleDelivery: (id: string, body: RescheduleRequest) =>
      request('rescheduleDelivery', { params: { id }, body }),
    returnToWarehouse: (id: string, body: ReturnRequest = {}) =>
      request('returnToWarehouse', { params: { id }, body }),
    decideFallback: (id: string, body: FallbackDecision) =>
      request('decideFallback', { params: { id }, body }),
    deliveryPhoto: (id: string) => request('deliveryPhoto', { params: { id } }),
    returnedParcels: () => request('returnedParcels'),
    inspectReturn: (id: string, body: InspectReturn) =>
      request('inspectReturn', { params: { id }, body }),
    cashReport: () => request('cashReport'),
    receiveHandover: (id: string, body: ReceiveHandover) =>
      request('receiveHandover', { params: { id }, body }),
    trackingLink: (id: string) => request('trackingLink', { params: { id } }),
    trackOrder: (token: string) => request('trackOrder', { params: { token } }),
    driverMe: () => request('driverMe'),
    driverStartShift: (body: ShiftStart = {}) =>
      request('driverStartShift', { body }),
    driverEndShift: () => request('driverEndShift'),
    setAvailability: (body: AvailabilityRequest) =>
      request('setAvailability', { body }),
    giveConsent: (location: boolean) =>
      request('giveConsent', { body: { location } }),
    acceptJob: (id: string) => request('acceptJob', { params: { id } }),
    pickupJob: (id: string) => request('pickupJob', { params: { id } }),
    askFallback: (id: string, reason: string) =>
      request('askFallback', { params: { id }, body: { reason } }),
    uploadDeliveryPhoto: (id: string, photoId: string, file: Blob) => {
      const form = new FormData();
      form.append('file', file, 'photo.jpg');
      return request('uploadDeliveryPhoto', {
        params: { id, photoId },
        form,
      });
    },
    sendLocation: (id: string, body: LocationBatch) =>
      request('sendLocation', { params: { id }, body }),
    driverSync: (body: SyncRequest) => request('driverSync', { body }),
    driverCash: () => request('driverCash'),
    submitHandover: (body: HandoverRequest) =>
      request('submitHandover', { body }),
    pushKey: () => request('pushKey'),
    subscribePush: (body: PushSubscriptionInput) =>
      request('subscribePush', { body }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
