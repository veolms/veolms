import { AcademyLogo } from "../components/AcademyLogo";

export interface AuthBrandMarkProps {
  className?: string;
}

export function AuthBrandMark({
  className = "auth-card__brand",
}: AuthBrandMarkProps) {
  return <AcademyLogo className={className} />;
}
