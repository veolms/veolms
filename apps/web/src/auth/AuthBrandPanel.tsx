import { AcademyLogo } from "../components/AcademyLogo";

export interface AuthBrandMarkProps {
  className?: string;
}

export function AuthBrandMark({
  className = "auth-card__brand",
}: AuthBrandMarkProps) {
  return (
    // A long name stays clear of the dialog's close button.
    <AcademyLogo className={`${className} [&_.academy-name]:pr-8`} />
  );
}
