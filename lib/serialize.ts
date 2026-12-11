import { Prisma } from "@prisma/client";

export type JsonSafe<T> = T extends bigint | Prisma.Decimal | Date
  ? string
  : T extends readonly (infer Item)[]
    ? JsonSafe<Item>[]
    : T extends object
      ? { [Key in keyof T]: JsonSafe<T[Key]> }
      : T;

export function serializeForJson<T>(value: T): JsonSafe<T> {
  if (typeof value === "bigint") {
    return value.toString() as JsonSafe<T>;
  }

  if (value instanceof Prisma.Decimal) {
    return value.toString() as JsonSafe<T>;
  }

  if (value instanceof Date) {
    return value.toISOString() as JsonSafe<T>;
  }

  if (Array.isArray(value)) {
    return value.map(serializeForJson) as JsonSafe<T>;
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, serializeForJson(item)]),
    ) as JsonSafe<T>;
  }

  return value as JsonSafe<T>;
}

export function jsonResponse<T>(data: T, init?: ResponseInit): Response {
  return Response.json(serializeForJson(data), init);
}
