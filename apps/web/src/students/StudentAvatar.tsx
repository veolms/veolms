import { useEffect, useState } from "react";

function initialsOf(name: string): string {
  return name
    .split(" ")
    .map((word) => word[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/** A student's picture, or their initials when there is none or it fails. */
export function StudentAvatar({
  name,
  src,
  size = 44,
}: {
  name: string;
  src: string | null | undefined;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (src && !failed)
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="block shrink-0 rounded-full bg-(--surface-strong) object-cover"
      />
    );
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      className="grid shrink-0 place-items-center rounded-full bg-(--surface-strong) font-bold text-(--text)"
    >
      {initialsOf(name || "S")}
    </span>
  );
}
