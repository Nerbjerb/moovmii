import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { getDeviceId } from "./deviceId";
import { getSettings, getPreferences, getFavorites, getTiles } from "./localStorageDB";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const res = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const baseUrl = queryKey[0] as string;

    // Serve preferences and settings from localStorage — no network needed
    if (baseUrl === '/api/preferences') {
      return getPreferences(getDeviceId()) as unknown;
    }
    if (baseUrl === '/api/settings') {
      return getSettings(getDeviceId()) as unknown;
    }
    if (baseUrl === '/api/tiles') {
      return getTiles(getDeviceId()) as unknown;
    }
    if (baseUrl === '/api/favorites') {
      return getFavorites(getDeviceId()) as unknown;
    }

    const res = await fetch(baseUrl, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
