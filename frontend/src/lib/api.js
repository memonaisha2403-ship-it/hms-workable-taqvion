import axios from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

const configuredApi = (process.env.REACT_APP_API_URL || "").trim().replace(/\/+$/, "");
export const API = !configuredApi
  ? "/api"
  : configuredApi.endsWith("/api")
    ? configuredApi
    : `${configuredApi}/api`;

export const api = axios.create({
  baseURL: API,
  withCredentials: true,
  timeout: 30000,
});

let refreshRequest;
const AUTH_ENDPOINTS = [
  "/auth/login",
  "/auth/patient-login",
  "/auth/verify-otp",
  "/auth/refresh",
  "/auth/logout",
];

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const request = error.config;
    const url = request?.url || "";
    const isAuthRequest = AUTH_ENDPOINTS.some((endpoint) => url.includes(endpoint));

    if (error.response?.status !== 401 || !request || request._retry || isAuthRequest) {
      return Promise.reject(error);
    }

    request._retry = true;
    if (!refreshRequest) {
      refreshRequest = axios
        .post(`${API}/auth/refresh`, null, { withCredentials: true, timeout: 30000 })
        .finally(() => {
          refreshRequest = undefined;
        });
    }

    try {
      await refreshRequest;
      return api(request);
    } catch (refreshError) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("tq-logout"));
      }
      return Promise.reject(refreshError);
    }
  },
);

export function errMsg(error) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string" && detail) return detail;
  if (detail && typeof detail.message === "string") return detail.message;
  if (!error?.response) return "Unable to reach the server. Check your connection and try again.";
  return error.response.data?.message || error.message || "The request could not be completed.";
}

export function useQ(path, params = null, options = {}) {
  const { live = false, ...queryOptions } = options || {};
  const query = useQuery({
    queryKey: ["api", path, params],
    queryFn: async () => (await api.get(path, { params: params || undefined })).data,
    enabled: Boolean(path) && queryOptions.enabled !== false,
    refetchInterval: live ? 15000 : queryOptions.refetchInterval,
    ...queryOptions,
  });
  const lastError = useRef(null);
  useEffect(() => {
    if (!query.error) {
      lastError.current = null;
      return;
    }
    if (lastError.current !== query.error) {
      lastError.current = query.error;
      if (query.error.response?.status !== 401) toast.error(errMsg(query.error));
    }
  }, [query.error]);
  return query;
}

export function useAct() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action, successMessage) => {
    setBusy(true);
    try {
      const result = await action();
      await queryClient.invalidateQueries();
      if (successMessage) toast.success(successMessage);
      return result;
    } catch (error) {
      toast.error(errMsg(error));
      return null;
    } finally {
      setBusy(false);
    }
  }, [queryClient]);

  return { run, busy };
}

export function today() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function fmtDate(value) {
  if (!value) return "—";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function inr(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

export async function openPdf(path) {
  const response = await api.get(path, { responseType: "blob" });
  const url = URL.createObjectURL(response.data);
  const tab = window.open("about:blank", "_blank");
  if (!tab) {
    const link = document.createElement("a");
    link.href = url;
    link.download = "document.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } else {
    tab.opener = null;
    tab.location.href = url;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function download(path, filename, params) {
  const response = await api.get(path, { params, responseType: "blob" });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}