import { useBrand } from "../store/academyBrand";
import type { ReactNode } from "react";
import {
  loginCardColumnClasses,
  loginCardFrameClasses,
} from "./LoginCardParts";

export function AuthPageFrame({ children }: { children: ReactNode }) {
  const brand = useBrand();
  return (
    <div className="auth-page">
      <div className={`auth-page__container ${loginCardFrameClasses}`}>
        <div className={`auth-page__form-column ${loginCardColumnClasses}`}>
          {children}
        </div>
      </div>

      <p className="auth-page__footer">
        <span className="wrap-anywhere">
          &copy; 2026 {brand.companyName || brand.name}. All rights reserved.
        </span>
      </p>
    </div>
  );
}
