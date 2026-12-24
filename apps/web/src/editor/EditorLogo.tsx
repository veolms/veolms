import { useId } from "react";
import type { EditorApp } from "./editorLink";

/**
 * The real logo of the editor a lesson opens in, drawn inline so it needs no
 * file and follows no theme (a brand mark keeps its own colours).
 *
 * VS Code: the shapes and colours of the logo in VS Code's own media folder
 * (code-icon.svg), without its soft glow filters, which are invisible at this
 * size. Antigravity: the outline of the "A" from Antigravity's own logo.svg;
 * its colours are matched by eye to the picture in the same folder, because
 * that picture is the only place its gradient is kept.
 */
export function EditorLogo({
  app,
  size = 18,
}: {
  app: EditorApp;
  size?: number;
}) {
  const id = useId().replace(/:/g, "");
  return app === "antigravity-ide" ? (
    <AntigravityLogo id={id} size={size} />
  ) : (
    <VsCodeLogo id={id} size={size} />
  );
}

function VsCodeLogo({ id, size }: { id: string; size: number }) {
  const mask = `${id}-mask`;
  const shine = `${id}-shine`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <mask
        id={mask}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="256"
        height="256"
        style={{ maskType: "alpha" }}
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          fill="#fff"
          d="M181.534 254.252a15.934 15.934 0 0 0 12.7-.488l52.706-25.361a16.002 16.002 0 0 0 9.06-14.42V42.018c0-6.15-3.522-11.754-9.06-14.42L194.234 2.238a15.939 15.939 0 0 0-18.185 3.097l-100.9 92.052-43.95-33.361a10.655 10.655 0 0 0-13.614.605L3.49 77.453c-4.648 4.227-4.653 11.54-.011 15.774L41.593 128 3.478 162.773c-4.642 4.235-4.637 11.547.011 15.775l14.097 12.822a10.655 10.655 0 0 0 13.613.606l43.95-33.362 100.9 92.053a15.915 15.915 0 0 0 5.485 3.585Zm10.505-184.367L115.479 128l76.56 58.115V69.885Z"
        />
      </mask>
      <g mask={`url(#${mask})`}>
        <path
          fill="#0065A9"
          d="M246.94 27.638 194.193 2.241a15.947 15.947 0 0 0-18.194 3.092L3.324 162.773c-4.645 4.235-4.64 11.547.011 15.775L17.44 191.37a10.667 10.667 0 0 0 13.622.606l207.941-157.75c6.976-5.291 16.996-.316 16.996 8.44v-.612a16 16 0 0 0-9.059-14.416Z"
        />
        <path
          fill="#007ACC"
          d="m246.94 228.362-52.747 25.397a15.95 15.95 0 0 1-18.194-3.092L3.324 93.227c-4.645-4.234-4.64-11.547.011-15.775L17.44 64.63a10.667 10.667 0 0 1 13.622-.605l207.941 157.748c6.976 5.292 16.996.317 16.996-8.44v.613a16.001 16.001 0 0 1-9.059 14.416Z"
        />
        <path
          fill="#1F9CF0"
          d="M194.196 253.763A15.955 15.955 0 0 1 176 250.667c5.904 5.904 16 1.722 16-6.628V11.961c0-8.35-10.096-12.532-16-6.628a15.955 15.955 0 0 1 18.196-3.097L246.934 27.6A16 16 0 0 1 256 42.017v171.965a16 16 0 0 1-9.066 14.419l-52.738 25.361Z"
        />
        <rect
          width="256"
          height="256"
          fill={`url(#${shine})`}
          opacity=".25"
          style={{ mixBlendMode: "overlay" }}
        />
      </g>
      <defs>
        <linearGradient
          id={shine}
          x1="128"
          y1=".66"
          x2="128"
          y2="255.34"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function AntigravityLogo({ id, size }: { id: string; size: number }) {
  const green = `${id}-green`;
  const red = `${id}-red`;
  const orange = `${id}-orange`;
  const letter =
    "M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 89.6992 93.695Z";
  return (
    <svg
      width={size}
      height={size}
      viewBox="9.75 10.95 92 92"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <defs>
        <radialGradient
          id={green}
          cx="38"
          cy="36"
          r="30"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#9FBD52" />
          <stop offset="1" stopColor="#9FBD52" stopOpacity="0" />
        </radialGradient>
        <radialGradient
          id={red}
          cx="74"
          cy="28"
          r="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#EF5144" />
          <stop offset="1" stopColor="#EF5144" stopOpacity="0" />
        </radialGradient>
        <radialGradient
          id={orange}
          cx="56"
          cy="20"
          r="20"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#F28A2E" />
          <stop offset="1" stopColor="#F28A2E" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={letter} fill="#2F88FF" />
      <path d={letter} fill={`url(#${green})`} />
      <path d={letter} fill={`url(#${red})`} />
      <path d={letter} fill={`url(#${orange})`} />
    </svg>
  );
}
