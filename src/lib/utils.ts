export function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

export function readableError(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
