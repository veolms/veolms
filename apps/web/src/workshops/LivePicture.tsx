import type { WorkshopKind } from "@veolms/contracts";
import { useState } from "react";

interface Person {
  name: string;
  avatarUrl: string | null;
}

export interface LivePictureProps {
  kind: WorkshopKind;
  coverUrl: string | null;
  title: string;
  host: Person;
  /** A meeting's first guests, and how many there are. */
  people?: readonly Person[];
  peopleCount?: number;
  /** Its width; it is always 16:9. */
  className?: string;
}

/** One colour a place, as the tiles of a call. */
const TILES = ["bg-[#3f6fb5]", "bg-[#2f8f86]", "bg-[#a86f22]", "bg-[#b85c70]"];
const GRIDS = [
  "grid-cols-1",
  "grid-cols-2",
  "grid-cols-3",
  "grid-cols-2 grid-rows-2",
];

const initials = (name: string) =>
  name
    .split(/\s+/u)
    .map((word) => word[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

function Face({
  person,
  imageClassName,
  textClassName,
}: {
  person: Person;
  imageClassName: string;
  textClassName: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return person.avatarUrl && failed !== person.avatarUrl ? (
    <img
      src={person.avatarUrl}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(person.avatarUrl)}
      className={`absolute max-w-none ${imageClassName}`}
    />
  ) : (
    <span className={`font-bold text-white ${textClassName}`}>
      {initials(person.name)}
    </span>
  );
}

/**
 * The picture of a meeting or workshop: its own, or one it makes itself. A
 * meeting shows its people as in a call, a workshop its name on the board
 * with the host beside it. The colours are the picture's, in every theme.
 */
export function LivePicture({
  kind,
  coverUrl,
  title,
  host,
  people = [],
  peopleCount = people.length,
  className = "w-40 rounded-[10px]",
}: LivePictureProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const frame = `relative block aspect-video shrink-0 overflow-hidden ${className}`;
  if (coverUrl && failed !== coverUrl)
    return (
      <img
        src={coverUrl}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(coverUrl)}
        className={`${frame} bg-(--surface-strong) object-cover`}
      />
    );
  if (kind === "workshop") {
    const name = title || "Workshop";
    // Smaller for a long word, so that it is not broken in two.
    const longest = Math.max(...name.split(/\s+/u).map((word) => word.length));
    return (
      <span
        aria-hidden="true"
        className={`${frame} [container-type:size] bg-[linear-gradient(#c9692b_89%,#8f431a_89%)]`}
      >
        <span
          className="absolute top-[7%] left-[4%] h-[74%] w-[61%] overflow-hidden rounded-[5cqh] border-[2.4cqh] border-solid border-[#f3d9b8] bg-[#1d2b2a] px-[4cqw] py-[4cqh] text-left leading-[1.16] font-bold [overflow-wrap:anywhere] text-white"
          style={{
            fontSize: `${Math.min(17, Math.max(10, 140 / longest))}cqh`,
          }}
        >
          <span className="line-clamp-3">{name}</span>
        </span>
        <Face
          person={host}
          imageClassName="right-[-3%] bottom-[-3%] h-[92%]"
          textClassName="absolute right-[5%] bottom-[22%] grid size-[27cqw] place-items-center rounded-full bg-[#1d2b2a] text-[20cqh]"
        />
      </span>
    );
  }
  const total = 1 + peopleCount;
  const shown = [host, ...people].slice(0, total > 4 ? 3 : 4);
  const places = Math.min(total, 4);
  return (
    <span
      aria-hidden="true"
      className={`${frame} grid! [container-type:size] gap-[2.4%] bg-[#27436e] p-[2.4%] ${GRIDS[places - 1]}`}
    >
      {shown.map((person, index) => (
        <span
          key={index}
          className={`relative grid min-h-0 place-items-center overflow-hidden rounded-[4px] ${TILES[index]}`}
        >
          <Face
            person={person}
            imageClassName={`bottom-[-7%] left-1/2 -translate-x-1/2 ${places === 2 || places === 3 ? "h-[74%]" : "h-[104%]"}`}
            textClassName={places === 1 ? "text-[36cqh]" : "text-[22cqh]"}
          />
        </span>
      ))}
      {total > 4 ? (
        <span className="grid min-h-0 place-items-center rounded-[4px] bg-[#2b3a55] text-[22cqh] font-bold text-white">
          +{total - 3}
        </span>
      ) : null}
    </span>
  );
}
