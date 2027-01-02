import { api, getApiBaseUrl } from "../../lib/api-client";
import type {
  AdminOrdersListResponse,
  LearnerOrdersListResponse,
  OrderResponse,
  OrdersListQueryInput,
  OrderStatsQueryInput,
  OrderStatsResponse,
  ExchangeRatesResponse,
  OrderCountryOptionsResponse,
  OrderCourseOptionsResponse,
  OrdersExportQueryInput,
  Invoice,
  OrderDirectRefundRequest,
  RefundResult,
  OrderView,
  NeedsRefundListQueryInput,
  NeedsRefundListResponse,
  RefundRequest,
  ReviewRefundRequest,
  CreateStudentRefundRequest,
  LearnerRefundRequest,
} from "@veolms/contracts";

/** `view` decides the response shape, so each list function fixes its own. */
export type OrdersListParams = Omit<OrdersListQueryInput, "view">;

export const ordersService = {
  /** Every order in the academy, with buyer and payment details. */
  listAdminOrders: (
    params?: OrdersListParams,
  ): Promise<AdminOrdersListResponse> => {
    return api.get<AdminOrdersListResponse>("/orders", {
      params: { ...params, view: "admin" },
    });
  },

  /** The signed-in user's own purchases. */
  listMyOrders: (
    params?: OrdersListParams,
  ): Promise<LearnerOrdersListResponse> => {
    return api.get<LearnerOrdersListResponse>("/orders", {
      params: { ...params, view: "student" },
    });
  },

  /** The courses the Orders screen filters by (staff). */
  listOrderCourseOptions: (): Promise<OrderCourseOptionsResponse> => {
    return api.get<OrderCourseOptionsResponse>("/orders/course-options");
  },

  /** The buyer countries seen across orders (staff). */
  listOrderCountryOptions: (): Promise<OrderCountryOptionsResponse> => {
    return api.get<OrderCountryOptionsResponse>("/orders/country-options");
  },

  /** Today's rates, for showing revenue in another currency. */
  getExchangeRates: (): Promise<ExchangeRatesResponse> => {
    return api.get<ExchangeRatesResponse>("/orders/exchange-rates");
  },

  /** A link that downloads every order matching the filters as CSV. */
  getOrdersExportUrl: (params: OrdersExportQueryInput): string => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === "") continue;
      query.set(
        key,
        value instanceof Date ? value.toISOString() : String(value),
      );
    }
    return `${getApiBaseUrl()}/orders/export.csv?${query.toString()}`;
  },

  getOrderStats: (
    params?: OrderStatsQueryInput,
  ): Promise<OrderStatsResponse> => {
    return api.get<OrderStatsResponse>("/orders/stats", { params });
  },

  /**
   * Money staff have to return by hand: surplus gateway payments and
   * duplicate purchases, newest first. Needs the same permission as the
   * admin orders list.
   */
  listNeedsRefund: (
    params?: NeedsRefundListQueryInput,
  ): Promise<NeedsRefundListResponse> => {
    return api.get<NeedsRefundListResponse>("/orders/needs-refund", {
      params,
    });
  },

  getOrder: (orderId: string, view?: OrderView): Promise<OrderResponse> => {
    return api.get<OrderResponse>(`/orders/${orderId}`, {
      params: view ? { view } : undefined,
    });
  },

  getInvoice: (orderId: string, view?: OrderView): Promise<Invoice> => {
    return api.get<Invoice>(`/orders/${orderId}/invoice`, {
      params: view ? { view } : undefined,
    });
  },

  getInvoiceDownloadUrl: (orderId: string, view?: OrderView): string => {
    const base = getApiBaseUrl();
    const queryString = view ? `?view=${encodeURIComponent(view)}` : "";
    return `${base}/orders/${orderId}/invoice/download${queryString}`;
  },

  /**
   * A learner asks for their purchase back (Purchase History). An eligible
   * purchase is refunded at once (`status: "approved"`); one paid by bank
   * transfer, or one the gateway did not refund, waits for staff
   * (`"pending"`).
   */
  requestRefund: (
    orderId: string,
    payload: CreateStudentRefundRequest,
  ): Promise<LearnerRefundRequest> => {
    return api.post<LearnerRefundRequest>(
      `/orders/${encodeURIComponent(orderId)}/refund-requests`,
      payload,
    );
  },

  refundOrder: (
    orderId: string,
    payload: OrderDirectRefundRequest,
  ): Promise<RefundResult> => {
    return api.post<RefundResult>(`/orders/${orderId}/refund`, payload);
  },

  /**
   * Approves or rejects a learner's refund request (admins only). Approving
   * issues the refund; for an order paid by manual transfer the payload
   * carries `outsideRefund`, and the refund is recorded in the same step.
   */
  reviewRefundRequest: (
    requestId: string,
    payload: ReviewRefundRequest,
  ): Promise<RefundRequest> => {
    return api.post<RefundRequest>(
      `/refund-requests/${encodeURIComponent(requestId)}/review`,
      payload,
    );
  },
};
