import {
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  Coupon,
  CreateCouponRequest,
  UpdateCouponRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { couponKeys } from "./coupons.keys";
import { couponsService } from "./coupons.service";

// A coupon's save never waits for the net: waiting, it was sent long after the
// person had been told their typing was lost. Offline it fails at once.
const networkMode = "always" as const;
const statusKey = ["coupons", "status"] as const;

export function useCreateCoupon() {
  const queryClient = useQueryClient();

  return useMutation<Coupon, ApiError, CreateCouponRequest>({
    networkMode,
    mutationFn: (payload) => couponsService.createCoupon(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: couponKeys.lists() });
    },
  });
}

export function useUpdateCoupon() {
  const queryClient = useQueryClient();

  return useMutation<
    Coupon,
    ApiError,
    { id: string; payload: UpdateCouponRequest }
  >({
    networkMode,
    mutationFn: ({ id, payload }) => couponsService.updateCoupon(id, payload),
    onSuccess: (updatedCoupon) => {
      queryClient.invalidateQueries({ queryKey: couponKeys.lists() });
      if (updatedCoupon?.id) {
        queryClient.invalidateQueries({
          queryKey: couponKeys.detail(updatedCoupon.id),
        });
      }
    },
  });
}

type StatusChange = { id: string; isActive: boolean };

/** The row switch: on or off, a coupon's presses in the order made. */
export function useSetCouponActive() {
  const queryClient = useQueryClient();

  // Not `useMutation`: its one scope would let a slow coupon hold up the rest.
  return (change: StatusChange) =>
    queryClient
      .getMutationCache()
      .build<Coupon, ApiError, StatusChange, unknown>(queryClient, {
        mutationKey: statusKey,
        networkMode,
        scope: { id: `coupon-status-${change.id}` },
        mutationFn: ({ id, isActive }) =>
          couponsService.updateCoupon(id, { isActive }),
        // Waited for, so the switch does not fall back while the list is read.
        onSuccess: (_, { id }) =>
          Promise.all([
            queryClient.invalidateQueries({ queryKey: couponKeys.lists() }),
            queryClient.invalidateQueries({ queryKey: couponKeys.detail(id) }),
          ]),
      })
      .execute(change);
}

/** What each coupon was last asked to be, while that is still being saved. */
export function usePendingCouponStatus() {
  const changes = useMutationState({
    filters: { mutationKey: statusKey, status: "pending" },
    select: (mutation) => mutation.state.variables as StatusChange,
  });
  return new Map(changes.map(({ id, isActive }) => [id, isActive]));
}
