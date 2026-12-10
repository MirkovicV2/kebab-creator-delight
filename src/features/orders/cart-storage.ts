export const cartKey = "dejavu.delivery.cart.v1";
export const attemptKey = "dejavu.delivery.attempt.v1";
export interface CartAttempt {
  fingerprint: string;
  attempt: string;
  ref?: string;
  cart?: string;
}

export function storedAttempt(): CartAttempt | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(attemptKey) || "null");
    return typeof saved?.fingerprint === "string" && typeof saved?.attempt === "string" ? saved : null;
  } catch {
    return null;
  }
}
