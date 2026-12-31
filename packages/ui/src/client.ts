import type { Input, OperationName, Output } from "@piggybenki/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export class CallError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

async function request(path: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new CallError("offline", "piggybenki could not be reached. Check that it is running.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new CallError(json?.error?.code ?? "internal", json?.error?.message ?? "Something went wrong. Try again.");
  return json;
}

/** How views reach the services. Phase 2 replaces this with Electrobun RPC. */
export const call = async <K extends OperationName>(name: K, input: Input<K>): Promise<Output<K>> =>
  (await request(`/api/call/${name}`, input)).result;

export interface AuthState { needsSetup: boolean; signupsOpen: boolean; signedIn: boolean }
export const auth = {
  state: (): Promise<AuthState> => request("/api/auth"),
  login: (input: { email: string; password: string }) => request("/api/auth/login", input),
  signup: (input: { name: string; email: string; password: string; timeZone: string }) => request("/api/auth/signup", input),
  logout: () => request("/api/auth/logout", {}),
};

export const useCall = <K extends OperationName>(name: K, input: Input<K>, options: { refetchInterval?: number; refetchIntervalInBackground?: boolean } = {}) =>
  useQuery({ ...options, queryKey: [name, input], queryFn: () => call(name, input), placeholderData: (previous) => previous });

/** Runs a change, then refreshes everything on screen, because one value can appear in many places. */
export function useAction<K extends OperationName>(name: K) {
  const queries = useQueryClient();
  return useMutation({ mutationFn: (input: Input<K>) => call(name, input), onSettled: () => queries.invalidateQueries() });
}
