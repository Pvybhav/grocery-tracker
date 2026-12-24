import type { BaseQueryFn } from '@reduxjs/toolkit/query';
import type { AxiosError, AxiosRequestConfig } from 'axios';
import { axiosClient } from './axios-client';

interface AxiosQueryArgs {
  url: string;
  method?: AxiosRequestConfig['method'];
  data?: AxiosRequestConfig['data'];
  params?: AxiosRequestConfig['params'];
}

interface AxiosQueryError {
  status: number | 'NETWORK_ERROR';
  data: unknown;
}

export const axiosBaseQuery =
  (): BaseQueryFn<AxiosQueryArgs, unknown, AxiosQueryError> =>
  async ({ url, method = 'GET', data, params }) => {
    try {
      const result = await axiosClient({ url, method, data, params });
      return { data: result.data };
    } catch (error) {
      const axiosError = error as AxiosError;
      return {
        error: {
          status: axiosError.response?.status ?? 'NETWORK_ERROR',
          data: axiosError.response?.data ?? axiosError.message,
        },
      };
    }
  };
