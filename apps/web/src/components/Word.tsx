import { look } from "@/design/look";

/** The name in Arabic, a drawing as large as the type that it stands in. */
export function Word({ className }: { className?: string }) {
  const { box, em, path } = look.word;
  const [, top, width, height] = box;
  return (
    <svg
      className={className}
      role="img"
      aria-label="درع"
      lang="ar"
      viewBox={box.join(" ")}
      style={{ width: `${width / em}em`, height: `${height / em}em`, verticalAlign: `${-(top + height) / em}em` }}
    >
      <path fill="currentColor" d={path} />
    </svg>
  );
}
