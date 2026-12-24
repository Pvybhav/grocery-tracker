import { createApi } from '@reduxjs/toolkit/query/react';
import { axiosBaseQuery } from './base-query';

export const api = createApi({
  reducerPath: 'api',
  baseQuery: axiosBaseQuery(),
  tagTypes: ['Household'],
  endpoints: () => ({}),
});
