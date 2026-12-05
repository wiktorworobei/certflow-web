import { api } from './store';
import type { Declaration } from './types';
import type { FgisReview } from './workspaceTypes';

export const fgisApi = api.injectEndpoints({
  endpoints: (b) => ({
    fgisReview: b.query<FgisReview, { firmId: string; id: string }>({
      query: ({ firmId, id }) => `/firms/${firmId}/declarations/${id}/fgis`,
      providesTags: ['Declarations'],
    }),
    prepareFgis: b.mutation<Declaration, { firmId: string; id: string; revision: number }>({
      query: ({ firmId, id, revision }) => ({
        url: `/firms/${firmId}/declarations/${id}/fgis/prepare`,
        method: 'POST',
        body: { revision },
      }),
      invalidatesTags: ['Declarations'],
    }),
    claimFgisDraft: b.mutation<
      { revision: number },
      { firmId: string; id: string; revision: number; attemptId: string }
    >({
      query: ({ firmId, id, ...body }) => ({
        url: `/firms/${firmId}/declarations/${id}/fgis/claim`,
        method: 'POST',
        body,
      }),
      // The editor must retain the reviewed snapshot until the external POST completes.
      invalidatesTags: (_result, error) => (error ? ['Declarations'] : []),
    }),
    recordFgisDraft: b.mutation<
      Declaration,
      {
        firmId: string;
        id: string;
        revision: number;
        documentId: string;
        assignedNumber: string;
        attemptId?: string;
        reviewed?: boolean;
      }
    >({
      query: ({ firmId, id, ...body }) => ({
        url: `/firms/${firmId}/declarations/${id}/fgis/draft`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (_result, error) => (error ? [] : ['Declarations']),
    }),
  }),
});
