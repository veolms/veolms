import { api } from "../../lib/api-client";
import { getDeviceTimeZone } from "../../lib/device-time-zone";
import { takeHeadStarted } from "../auth/currentUserHeadStart";
import {
  analyticsCoursesResponseSchema,
  analyticsOverviewResponseSchema,
  analyticsRevenueResponseSchema,
  dashboardSummaryResponseSchema,
} from "@veolms/contracts";
import type { DashboardRange } from "@veolms/contracts";

export interface AnalyticsFilterParams {
  from?: string;
  to?: string;
  courseId?: string;
}

/** Admins read the whole academy; everyone else their own courses. */
export type AnalyticsScope = "admin" | "instructor";

/** Days start at this device's midnight, as on Orders. */
const withDeviceDays = <Params extends object>(params: Params) => ({
  ...params,
  timeZone: getDeviceTimeZone(),
});

export const analyticsService = {
  getOverview: async (scope: AnalyticsScope, params: AnalyticsFilterParams) =>
    analyticsOverviewResponseSchema.parse(
      await api.get<unknown>(`/analytics/${scope}/overview`, {
        params: withDeviceDays(params),
      }),
    ),
  getRevenue: async (scope: AnalyticsScope, params: AnalyticsFilterParams) =>
    analyticsRevenueResponseSchema.parse(
      await api.get<unknown>(`/analytics/${scope}/revenue`, {
        params: withDeviceDays(params),
      }),
    ),
  getCourses: async (scope: AnalyticsScope, params: AnalyticsFilterParams) =>
    analyticsCoursesResponseSchema.parse(
      await api.get<unknown>(`/analytics/${scope}/courses`, {
        params: withDeviceDays(params),
      }),
    ),
  getDashboard: async (range: DashboardRange = "30d") =>
    dashboardSummaryResponseSchema.parse(
      (range === "30d" ? await takeHeadStarted("dashboard") : undefined) ??
        (await api.get<unknown>("/analytics/dashboard", {
          params: withDeviceDays({ range }),
        })),
    ),
};
