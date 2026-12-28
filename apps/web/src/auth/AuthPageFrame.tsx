import { useBrand } from "../store/academyBrand";
import type { ReactNode } from "react";
import {
  loginCardColumnClasses,
  loginCardFrameClasses,
} from "./LoginCardParts";

export function AuthPageFrame({ children }: { children: ReactNode }) {
  const brandName = useBrand().name;
  return (
    <div className="auth-page">
      <div className={`auth-page__container ${loginCardFrameClasses}`}>
        <div className={`auth-page__form-column ${loginCardColumnClasses}`}>
          {children}
        </div>
      </div>

      <p className="auth-page__footer">
        <span>&copy; 2026 {brandName}. All rights reserved.</span>
      </p>
    </div>
  );
}
