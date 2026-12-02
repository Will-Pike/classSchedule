import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, startOfWeek, type ISODate } from '../lib/dates'
import { api, json } from './client'
import type { ClassDetail, ClassInput, ClassSummary, Conflict, ReferenceData } from './types'

export const queryKeys = {
  classes: ['classes'] as const,
  week: (monday: ISODate) => ['classes', 'week', monday] as const,
  detail: (id: number) => ['classes', 'detail', id] as const,
  reference: ['reference'] as const,
  validate: (input: ClassInput | null, excludeId?: number) =>
    ['validate', input, excludeId ?? null] as const,
}

/** All classes in the week containing `date` (one request per week). */
export function useWeekClasses(date: ISODate) {
  const monday = startOfWeek(date)
  return useQuery({
    queryKey: queryKeys.week(monday),
    queryFn: () => api<ClassSummary[]>(`/api/classes?from=${monday}&to=${addDays(monday, 6)}`),
  })
}

export function useClass(id: number | undefined) {
  return useQuery({
    queryKey: queryKeys.detail(id ?? -1),
    queryFn: () => api<ClassDetail>(`/api/classes/${id}`),
    enabled: id !== undefined,
  })
}

/** Rooms, instructors and students for the form. Seed data, so cache it long. */
export function useReferenceData() {
  return useQuery({
    queryKey: queryKeys.reference,
    queryFn: async (): Promise<ReferenceData> => {
      const [rooms, instructors, students] = await Promise.all([
        api<ReferenceData['rooms']>('/api/rooms'),
        api<ReferenceData['instructors']>('/api/instructors'),
        api<ReferenceData['students']>('/api/students'),
      ])
      return { rooms, instructors, students }
    },
    staleTime: 5 * 60_000,
  })
}

export function useSaveClass() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id?: number; input: ClassInput }) =>
      id === undefined
        ? api<ClassDetail>('/api/classes', json('POST', input))
        : api<ClassDetail>(`/api/classes/${id}`, json('PUT', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.classes }),
  })
}

export function useDeleteClass() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api<void>(`/api/classes/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.classes }),
  })
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(t)
  }, [value, delayMs])
  return debounced
}

/**
 * Live conflict check while the form is edited: calls the dry-run
 * POST /api/classes/validate once the input is complete and has settled.
 */
export function useConflictCheck(input: ClassInput | null, excludeId?: number) {
  const debounced = useDebouncedValue(input, 400)
  return useQuery({
    queryKey: queryKeys.validate(debounced, excludeId),
    queryFn: () =>
      api<{ conflicts: Conflict[] }>(
        `/api/classes/validate${excludeId !== undefined ? `?exclude_id=${excludeId}` : ''}`,
        json('POST', debounced),
      ),
    enabled: debounced !== null,
    retry: false,
    staleTime: 0,
  })
}
