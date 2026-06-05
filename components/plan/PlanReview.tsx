import { useState, useCallback } from 'react'
import { View, Text, ScrollView, Pressable, Modal, TextInput, Platform, SafeAreaView, Alert } from 'react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import type { GeneratedPlan, PlanWeek, PlanSession, Discipline } from '../../types/plan'
import type { GoalType, DayOfWeek } from '../../types'
import { GOAL_META, DAY_NAMES } from '../../types'
import { cn, timeStringToDate, dateToTimeString } from '../../lib/utils'
import { supabase } from '../../lib/supabase'

const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function getWeekStart(startDate: string, weekNumber: number): Date {
  const planStart = parseLocalDate(startDate)
  const d = new Date(planStart)
  d.setDate(planStart.getDate() + (weekNumber - 1) * 7)
  return d
}

function getSessionDate(startDate: string, weekNumber: number, dayOfWeek: DayOfWeek): Date {
  const weekStart = getWeekStart(startDate, weekNumber)
  const diff = (dayOfWeek - weekStart.getDay() + 7) % 7
  const d = new Date(weekStart)
  d.setDate(weekStart.getDate() + diff)
  return d
}

function formatWeekRange(from: Date, to: Date): string {
  const fm = MONTH_SHORT[from.getMonth()]
  const tm = MONTH_SHORT[to.getMonth()]
  return fm === tm
    ? `${fm} ${from.getDate()}–${to.getDate()}`
    : `${fm} ${from.getDate()} – ${tm} ${to.getDate()}`
}

const DISCIPLINE_COLOR: Record<Discipline, string> = {
  RUN: 'text-green-400', BIKE: 'text-blue-400', SWIM: 'text-teal-400',
  STRENGTH: 'text-orange-400', HYROX: 'text-red-400', BRICK: 'text-purple-400', REST: 'text-neutral-500',
}
const DISCIPLINE_DOT: Record<Discipline, string> = {
  RUN: 'bg-green-400', BIKE: 'bg-blue-400', SWIM: 'bg-teal-400',
  STRENGTH: 'bg-orange-400', HYROX: 'bg-red-400', BRICK: 'bg-purple-400', REST: 'bg-neutral-600',
}
const DAY_SHORT = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
const DAYS_ORDER: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]
const INTENSITY_OPTIONS = ['Easy', 'Moderate', 'Threshold', 'Hard', 'Race Sim', 'Long', 'Recovery']

interface EditingSession {
  weekNumber: number
  session: PlanSession
  newDayOfWeek: DayOfWeek
  newWorkoutType: string
  newDescription: string
  newDurationMinutes: number
  newStartTime: string  // HH:MM
}

interface Props {
  plan: GeneratedPlan
  planId: string | null
  userId: string | null
  onApprove: () => void
  approving: boolean
  autoSync?: boolean
  onPlanUpdated?: (updatedPlan: GeneratedPlan) => void
}

export function PlanReview({ plan, planId, userId, onApprove, approving, autoSync = true, onPlanUpdated }: Props) {
  const [expandedWeeks, setExpandedWeeks] = useState<Set<number>>(new Set([1]))
  const [editing, setEditing] = useState<EditingSession | null>(null)
  const [durationInput, setDurationInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [showTimePicker, setShowTimePicker] = useState(false)

  function toggleWeek(n: number) {
    setExpandedWeeks(prev => {
      const next = new Set(prev)
      next.has(n) ? next.delete(n) : next.add(n)
      return next
    })
  }

  async function openEdit(weekNumber: number, session: PlanSession) {
    setDurationInput(String(session.durationMinutes))

    // Load the actual scheduled start time from the workouts table if available
    let initialStartTime = '07:00'
    if (planId) {
      const { data } = await supabase.from('workouts')
        .select('actual_start_time')
        .eq('plan_id', planId)
        .eq('week_number', weekNumber)
        .eq('day_of_week', session.dayOfWeek)
        .maybeSingle()
      if (data?.actual_start_time) {
        const d = new Date(data.actual_start_time)
        initialStartTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      }
    }

    setEditing({
      weekNumber,
      session,
      newDayOfWeek: session.dayOfWeek as DayOfWeek,
      newWorkoutType: session.workoutType,
      newDescription: session.description,
      newDurationMinutes: session.durationMinutes,
      newStartTime: initialStartTime,
    })
  }

  function saveEdit() {
    if (!editing || !planId || !userId) return

    if (!autoSync) {
      const dayName = DAY_SHORT[editing.newDayOfWeek] ?? 'selected day'
      const sessionLabel = `${editing.session.discipline} ${editing.newWorkoutType}`
      Alert.alert(
        'Update calendar?',
        `"${sessionLabel}" will be moved to ${dayName} on your Google Calendar.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Save & update', style: 'default', onPress: () => performSaveEdit() },
        ]
      )
      return
    }

    performSaveEdit()
  }

  async function performSaveEdit() {
    if (!editing || !planId || !userId) return
    setSaving(true)
    try {
      const { data } = await supabase.functions.invoke('edit-session', {
        body: {
          userId,
          planId,
          weekNumber: editing.weekNumber,
          dayOfWeek: editing.session.dayOfWeek,
          newDayOfWeek: editing.newDayOfWeek !== editing.session.dayOfWeek ? editing.newDayOfWeek : undefined,
          newWorkoutType: editing.newWorkoutType !== editing.session.workoutType ? editing.newWorkoutType : undefined,
          newDescription: editing.newDescription !== editing.session.description ? editing.newDescription : undefined,
          newDurationMinutes: editing.newDurationMinutes !== editing.session.durationMinutes ? editing.newDurationMinutes : undefined,
          newStartTime: editing.newStartTime,
          utcOffsetMinutes: -new Date().getTimezoneOffset(),
        },
      })

      if (data?.ok) {
        const updatedPlan: GeneratedPlan = {
          ...plan,
          weeks: plan.weeks.map(w => {
            if (w.weekNumber !== editing.weekNumber) return w
            const dur = editing.newDurationMinutes
            const durStr = dur >= 60 ? `${Math.floor(dur/60)}h${dur%60?`${dur%60}min`:''}` : `${dur}min`
            return {
              ...w,
              sessions: w.sessions.map(s => {
                if (s.dayOfWeek !== editing.session.dayOfWeek) return s
                return {
                  ...s,
                  dayOfWeek: editing.newDayOfWeek,
                  workoutType: editing.newWorkoutType,
                  description: editing.newDescription,
                  durationMinutes: editing.newDurationMinutes,
                  calendarTitle: `${s.discipline} ${editing.newWorkoutType} - ${durStr}`,
                }
              }),
            }
          }),
        }
        onPlanUpdated?.(updatedPlan)
        setEditing(null)
      } else {
        Alert.alert('Edit failed', data?.error ?? 'Could not update the calendar event. Try syncing manually.')
        setEditing(null)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <View className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 20, paddingBottom: 130 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="flex-row items-center gap-3 mb-1">
          <Text className="text-3xl">{GOAL_META[plan.goalType as GoalType]?.icon ?? '🏃'}</Text>
          <Text className="text-2xl font-semibold text-white flex-1">
            {GOAL_META[plan.goalType as GoalType]?.label ?? plan.goalType}
          </Text>
        </View>
        <Text className="text-sm text-neutral-400 mb-5">
          {autoSync
            ? 'Tap any session to edit it. Changes sync to your calendar automatically.'
            : 'Tap any session to edit it. You\'ll confirm before any calendar changes are applied.'}
        </Text>

        {/* Stats */}
        <View className="flex-row gap-3 mb-5">
          {[
            { label: 'Weeks',    value: String(plan.totalWeeks) },
            { label: 'Peak/wk', value: `${plan.peakStats.peakWeekHours}h` },
            { label: 'Sessions',value: `${plan.peakStats.sessionsPerWeek}/wk` },
          ].map(({ label, value }) => (
            <View key={label} className="flex-1 bg-surface border border-border rounded-xl p-3">
              <Text className="text-xs text-neutral-500 mb-1">{label}</Text>
              <Text className="text-lg font-semibold text-white">{value}</Text>
            </View>
          ))}
        </View>

        {/* Phase bar */}
        {plan.phases.length > 0 && (
          <View className="mb-5">
            <View className="flex-row gap-0.5 h-2 rounded-full overflow-hidden mb-2">
              {plan.phases.map((phase, i) => {
                const colors = ['bg-blue-700','bg-blue-500','bg-accent','bg-blue-300','bg-blue-200']
                return <View key={phase.name} className={colors[i % colors.length]} style={{ flex: (phase.endWeek - phase.startWeek + 1) }} />
              })}
            </View>
            <View className="flex-row flex-wrap gap-x-4 gap-y-1">
              {plan.phases.map(p => (
                <Text key={p.name} className="text-xs text-neutral-400">
                  {p.name} <Text className="text-neutral-600">wk {p.startWeek}–{p.endWeek}</Text>
                </Text>
              ))}
            </View>
          </View>
        )}

        {/* Weeks */}
        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-xs font-medium text-neutral-500 uppercase tracking-wider">
            All {plan.totalWeeks} weeks
          </Text>
          <View className="flex-row gap-3">
            <Pressable onPress={() => setExpandedWeeks(new Set(plan.weeks.map(w => w.weekNumber)))}>
              <Text className="text-xs text-neutral-500">Expand all</Text>
            </Pressable>
            <Pressable onPress={() => setExpandedWeeks(new Set())}>
              <Text className="text-xs text-neutral-500">Collapse all</Text>
            </Pressable>
          </View>
        </View>

        <View className="gap-2">
          {plan.weeks.map(week => (
            <WeekCard
              key={week.weekNumber}
              week={week}
              expanded={expandedWeeks.has(week.weekNumber)}
              onToggle={() => toggleWeek(week.weekNumber)}
              onEditSession={(session) => openEdit(week.weekNumber, session)}
              startDate={plan.startDate}
              raceDate={plan.raceDate}
              totalWeeks={plan.totalWeeks}
            />
          ))}

          {/* Race Day — always the final entry in the plan */}
          {plan.raceDate && (() => {
            const rd = parseLocalDate(plan.raceDate!)
            const rdStr = `${MONTH_SHORT[rd.getMonth()]} ${rd.getDate()}, ${rd.getFullYear()}`
            return (
              <View className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl px-4 py-4 flex-row items-center gap-3">
                <Text style={{ fontSize: 28 }}>🏆</Text>
                <View className="flex-1">
                  <Text className="text-sm font-semibold text-yellow-400">Race Day</Text>
                  <Text className="text-xs text-neutral-500 mt-0.5">{rdStr} · All the training leads here</Text>
                </View>
              </View>
            )
          })()}
        </View>
      </ScrollView>

      {/* Sticky footer */}
      <View className="absolute bottom-0 left-0 right-0 px-5 pb-8 pt-4 bg-background border-t border-border">
        <Button
          label={approving ? 'Adding to calendar…' : 'Add to Google Calendar'}
          onPress={onApprove}
          loading={approving}
          size="lg"
          className="w-full"
        />
        <Text className="text-xs text-neutral-600 text-center mt-2">
          All {plan.totalWeeks} weeks · times chosen around your calendar
        </Text>
      </View>

      {/* Session edit modal */}
      {editing && (
        <Modal visible animationType="slide" onRequestClose={() => setEditing(null)}>
          <SafeAreaView className="flex-1 bg-background">
            <View className="border-b border-border px-4 py-3.5 flex-row items-center justify-between">
              <Pressable onPress={() => setEditing(null)}>
                <Text className="text-neutral-400">Cancel</Text>
              </Pressable>
              <Text className="text-sm font-semibold text-white">Edit session</Text>
              <Pressable onPress={saveEdit} disabled={saving}>
                <Text className={saving ? 'text-neutral-600' : 'text-accent font-semibold'}>
                  {saving ? 'Saving…' : 'Save'}
                </Text>
              </Pressable>
            </View>

            <ScrollView className="flex-1" contentContainerStyle={{ padding: 20, gap: 24 }} keyboardShouldPersistTaps="handled">
              {/* Day */}
              <View>
                <Text className="text-xs font-medium text-neutral-500 uppercase tracking-wider mb-3">Day</Text>
                <View className="flex-row flex-wrap gap-2">
                  {DAYS_ORDER.map(day => (
                    <Pressable
                      key={day}
                      onPress={() => setEditing(e => e ? { ...e, newDayOfWeek: day } : e)}
                      className={cn('px-3 py-1.5 rounded-lg border', editing.newDayOfWeek === day ? 'bg-blue-500/10 border-accent' : 'bg-surface border-border')}
                    >
                      <Text className={editing.newDayOfWeek === day ? 'text-accent text-sm font-medium' : 'text-neutral-400 text-sm'}>
                        {DAY_NAMES[day]}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Workout type / intensity */}
              <View>
                <Text className="text-xs font-medium text-neutral-500 uppercase tracking-wider mb-3">Workout type</Text>
                <View className="flex-row flex-wrap gap-2">
                  {INTENSITY_OPTIONS.map(opt => (
                    <Pressable
                      key={opt}
                      onPress={() => setEditing(e => e ? { ...e, newWorkoutType: opt } : e)}
                      className={cn('px-3 py-1.5 rounded-lg border', editing.newWorkoutType === opt ? 'bg-blue-500/10 border-accent' : 'bg-surface border-border')}
                    >
                      <Text className={editing.newWorkoutType === opt ? 'text-accent text-sm font-medium' : 'text-neutral-400 text-sm'}>{opt}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Duration */}
              <View>
                <Text className="text-xs font-medium text-neutral-500 uppercase tracking-wider mb-3">Duration (minutes)</Text>
                <TextInput
                  value={durationInput}
                  onChangeText={t => {
                    setDurationInput(t)
                    const n = parseInt(t, 10)
                    if (!isNaN(n) && n > 0) setEditing(e => e ? { ...e, newDurationMinutes: n } : e)
                  }}
                  keyboardType="number-pad"
                  className="h-12 px-4 bg-surface border border-border rounded-xl text-white text-base"
                  placeholder="e.g. 60"
                  placeholderTextColor="#525252"
                  selectTextOnFocus
                />
              </View>

              {/* Preferred start time — inline spinner (no nested modal to avoid iOS re-render bug) */}
              <View>
                <Text className="text-xs font-medium text-neutral-500 uppercase tracking-wider mb-3">Preferred start time</Text>
                <Pressable
                  onPress={() => setShowTimePicker(t => !t)}
                  className="h-12 px-4 bg-surface border border-border rounded-xl flex-row items-center justify-between"
                >
                  <Text className="text-white text-base">{editing.newStartTime}</Text>
                  <Text className="text-accent text-sm font-medium">{showTimePicker ? 'Done' : 'Change'}</Text>
                </Pressable>
                {showTimePicker && (
                  <View className="mt-2 bg-surface border border-border rounded-xl overflow-hidden">
                    <DateTimePicker
                      value={timeStringToDate(editing.newStartTime)}
                      mode="time"
                      display="spinner"
                      minuteInterval={5}
                      onChange={(_, d) => {
                        if (d) setEditing(e => e ? { ...e, newStartTime: dateToTimeString(d) } : e)
                      }}
                      textColor="#ffffff"
                    />
                  </View>
                )}
              </View>

              {/* Description */}
              <View>
                <Text className="text-xs font-medium text-neutral-500 uppercase tracking-wider mb-3">Description</Text>
                <TextInput
                  value={editing.newDescription}
                  onChangeText={t => setEditing(e => e ? { ...e, newDescription: t } : e)}
                  multiline
                  numberOfLines={3}
                  className="px-4 py-3 bg-surface border border-border rounded-xl text-white text-sm leading-relaxed"
                  style={{ minHeight: 80, textAlignVertical: 'top' }}
                  placeholderTextColor="#525252"
                />
              </View>
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  )
}

function WeekCard({ week, expanded, onToggle, onEditSession, startDate, raceDate, totalWeeks }: {
  week: PlanWeek
  expanded: boolean
  onToggle: () => void
  onEditSession: (session: PlanSession) => void
  startDate: string
  raceDate?: string | null
  totalWeeks?: number
}) {
  const weekStart = getWeekStart(startDate, week.weekNumber)
  const weekEnd7 = new Date(weekStart); weekEnd7.setDate(weekStart.getDate() + 6)

  // Detect race week from the phase flag (new plans) OR from the week being the last
  // week in the plan whose date range contains the race date (old plans in the DB).
  const isRaceWeek = week.phase === 'Race Week' || (() => {
    if (!raceDate || !totalWeeks || week.weekNumber !== totalWeeks) return false
    const rd = parseLocalDate(raceDate)
    return rd >= weekStart && rd <= weekEnd7
  })()

  const isRecovery = !isRaceWeek && week.weekNumber % 4 === 0
  // Race week: cap the displayed date range at the actual race date
  const weekEnd = isRaceWeek && raceDate ? parseLocalDate(raceDate) : weekEnd7
  const dateRange = formatWeekRange(weekStart, weekEnd)

  return (
    <Pressable onPress={onToggle} className={cn('border rounded-xl overflow-hidden', isRaceWeek ? 'bg-yellow-500/5 border-yellow-500/20' : 'bg-surface border-border')}>
      <View className="flex-row items-center justify-between px-4 py-3">
        <View className="flex-row items-center gap-2.5 flex-1 flex-wrap">
          <Text className="text-sm font-semibold text-white">Week {week.weekNumber}</Text>
          <Badge
            label={isRaceWeek ? 'Race Week' : isRecovery ? 'Recovery' : week.phase}
            variant={isRaceWeek || isRecovery ? 'warning' : 'default'}
          />
          <Text className="text-xs text-neutral-600">{dateRange}</Text>
        </View>
        <View className="flex-row items-center gap-3">
          {!isRaceWeek && <Text className="text-xs text-neutral-500">{week.totalHours}h · {week.sessions.length} sessions</Text>}
          <Text className="text-neutral-600 text-xs">{expanded ? '▲' : '▼'}</Text>
        </View>
      </View>

      <View className="flex-row gap-1.5 px-4 pb-3">
        {isRaceWeek
          ? <Text className="text-xs text-yellow-600/70">Rest · no scheduled workouts</Text>
          : week.sessions.map((s, i) => (
              <View key={i} className={cn('w-2 h-2 rounded-full', DISCIPLINE_DOT[s.discipline as Discipline] ?? 'bg-neutral-600')} />
            ))
        }
      </View>

      {expanded && (
        <View className="border-t border-border">
          {isRaceWeek ? (
            <View className="px-4 py-4 items-center">
              <Text className="text-2xl mb-2">🏆</Text>
              <Text className="text-sm text-neutral-300 font-medium">It's race week</Text>
              <Text className="text-xs text-neutral-500 text-center mt-1">
                Rest, stay loose, and trust your training. The race is on the calendar below.
              </Text>
            </View>
          ) : (
            [...week.sessions].sort((a, b) => {
              const dateA = getSessionDate(startDate, week.weekNumber, a.dayOfWeek as DayOfWeek)
              const dateB = getSessionDate(startDate, week.weekNumber, b.dayOfWeek as DayOfWeek)
              return dateA.getTime() - dateB.getTime()
            }).map((session, i) => {
              const sessionDate = getSessionDate(startDate, week.weekNumber, session.dayOfWeek as DayOfWeek)
              return (
                <Pressable
                  key={i}
                  onPress={() => onEditSession(session)}
                  className={cn('flex-row items-start gap-3 px-4 py-3', i < week.sessions.length - 1 && 'border-b border-border')}
                >
                  <View className="w-12 mt-0.5">
                    <Text className="text-xs text-neutral-500">{DAY_SHORT[session.dayOfWeek]}</Text>
                    <Text className="text-xs text-neutral-700">{MONTH_SHORT[sessionDate.getMonth()]} {sessionDate.getDate()}</Text>
                  </View>
                  <Text className={cn('text-xs font-semibold w-14 mt-0.5', DISCIPLINE_COLOR[session.discipline as Discipline] ?? 'text-neutral-400')}>
                    {session.discipline}
                  </Text>
                  <View className="flex-1">
                    <Text className="text-xs text-white font-medium">{session.workoutType}</Text>
                    <Text className="text-xs text-neutral-500 mt-0.5">{session.description}</Text>
                  </View>
                  <View className="items-end gap-0.5">
                    <Text className="text-xs text-neutral-500">
                      {session.durationMinutes >= 60
                        ? `${Math.floor(session.durationMinutes/60)}h${session.durationMinutes%60?`${session.durationMinutes%60}m`:''}`
                        : `${session.durationMinutes}m`}
                    </Text>
                    <Text className="text-xs text-neutral-700">Edit →</Text>
                  </View>
                </Pressable>
              )
            })
          )}
          {week.notes && (
            <View className="px-4 py-2 bg-[#1a1a1a] border-t border-border">
              <Text className="text-xs text-neutral-500 italic">{week.notes}</Text>
            </View>
          )}
        </View>
      )}
    </Pressable>
  )
}
