import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  createPostApi,
  DAY_NAMES,
  deletePostApi,
  formatMinutesAsClock,
  saveAvailabilityApi,
  updatePostStatusApi,
} from "../api/client";
import type {
  AvailabilitySlot,
  DeliveryMode,
  DurationMinutes,
  PostType,
  SkillLevel,
  SkillPost,
} from "../types/api";

interface SkillsAvailabilityTabProps {
  myPosts: SkillPost[];
  availability: AvailabilitySlot[];
  onRefresh: () => Promise<void>;
}

const CATEGORIES = ["Programming", "Design", "Data", "Math", "Languages", "Writing", "Other"];

export function SkillsAvailabilityTab({
  myPosts,
  availability,
  onRefresh,
}: SkillsAvailabilityTabProps) {
  const [postType, setPostType] = useState<PostType>("OFFER");
  const [skillName, setSkillName] = useState("");
  const [category, setCategory] = useState("Programming");
  const [level, setLevel] = useState<SkillLevel>("INTERMEDIATE");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("ONLINE");
  const [durationMinutes, setDurationMinutes] = useState<DurationMinutes>(60);
  const [description, setDescription] = useState("");
  const [postError, setPostError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [startHour, setStartHour] = useState(18);
  const [endHour, setEndHour] = useState(20);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [savingSlots, setSavingSlots] = useState(false);

  const handleCreatePost = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setPostError(null);
    try {
      await createPostApi({
        postType,
        skillName,
        category,
        level,
        deliveryMode,
        durationMinutes,
        description,
      });
      setSkillName("");
      setDescription("");
      await onRefresh();
    } catch (err) {
      setPostError(err instanceof Error ? err.message : "Could not create skill post.");
    } finally {
      setCreating(false);
    }
  };

  const handleAddSlot = async () => {
    if (!Number.isInteger(startHour) || !Number.isInteger(endHour)) {
      setSlotError("Start and end hours must be whole numbers.");
      return;
    }
    if (startHour < 0 || startHour > 23 || endHour < 1 || endHour > 24) {
      setSlotError("Start hour must be 0–23 and end hour must be 1–24.");
      return;
    }
    const startMinute = startHour * 60;
    const endMinute = endHour * 60;
    if (endMinute - startMinute < 30) {
      setSlotError("End time must be at least 30 minutes after start time.");
      return;
    }
    setSavingSlots(true);
    setSlotError(null);
    try {
      await saveAvailabilityApi([...availability, { dayOfWeek, startMinute, endMinute }]);
      await onRefresh();
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : "Failed to save availability.");
    } finally {
      setSavingSlots(false);
    }
  };

  const handleRemoveSlot = async (indexToRemove: number) => {
    setSavingSlots(true);
    setSlotError(null);
    try {
      await saveAvailabilityApi(availability.filter((_, idx) => idx !== indexToRemove));
      await onRefresh();
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : "Failed to remove availability slot.");
    } finally {
      setSavingSlots(false);
    }
  };

  const handleTogglePostStatus = async (post: SkillPost) => {
    setPostError(null);
    try {
      const next = post.status === "OPEN" ? "PAUSED" : "OPEN";
      await updatePostStatusApi(post.id, next);
      await onRefresh();
    } catch (err) {
      setPostError(err instanceof Error ? err.message : "Could not update post status.");
    }
  };

  const handleDeletePost = async (postId: string) => {
    setPostError(null);
    try {
      await deletePostApi(postId);
      await onRefresh();
    } catch (err) {
      setPostError(err instanceof Error ? err.message : "Could not delete post.");
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
      {/* Skill Offers & Requests */}
      <div className="space-y-4">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">Post a Skill Offer or Request</h2>
          {postError && (
            <p role="alert" className="mt-2 rounded bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
              {postError}
            </p>
          )}
          <form onSubmit={(e) => void handleCreatePost(e)} className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPostType("OFFER")}
                className={`rounded-lg border py-1.5 text-xs font-semibold ${
                  postType === "OFFER"
                    ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                    : "border-slate-200 text-slate-600"
                }`}
              >
                Skill Offer (Teach)
              </button>
              <button
                type="button"
                onClick={() => setPostType("REQUEST")}
                className={`rounded-lg border py-1.5 text-xs font-semibold ${
                  postType === "REQUEST"
                    ? "border-indigo-600 bg-indigo-50 text-indigo-800"
                    : "border-slate-200 text-slate-600"
                }`}
              >
                Skill Request (Learn)
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="skill-name" className="block text-xs font-medium text-slate-700">
                  Skill Name
                </label>
                <input
                  id="skill-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                  placeholder="e.g., React, PostgreSQL, IELTS"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="skill-category" className="block text-xs font-medium text-slate-700">
                  Category
                </label>
                <select
                  id="skill-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-600 focus:outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="skill-level" className="block text-xs font-medium text-slate-700">
                  Level
                </label>
                <select
                  id="skill-level"
                  value={level}
                  onChange={(e) => setLevel(e.target.value as SkillLevel)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
                >
                  <option value="BEGINNER">Beginner</option>
                  <option value="INTERMEDIATE">Intermediate</option>
                  <option value="ADVANCED">Advanced</option>
                </select>
              </div>
              <div>
                <label htmlFor="skill-mode" className="block text-xs font-medium text-slate-700">
                  Mode
                </label>
                <select
                  id="skill-mode"
                  value={deliveryMode}
                  onChange={(e) => setDeliveryMode(e.target.value as DeliveryMode)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
                >
                  <option value="ONLINE">Online</option>
                  <option value="IN_PERSON">In Person</option>
                  <option value="EITHER">Either</option>
                </select>
              </div>
              <div>
                <label htmlFor="skill-duration" className="block text-xs font-medium text-slate-700">
                  Duration
                </label>
                <select
                  id="skill-duration"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value) as DurationMinutes)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
                >
                  <option value={30}>30 min</option>
                  <option value={60}>60 min</option>
                  <option value={90}>90 min</option>
                  <option value={120}>120 min</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="skill-desc" className="block text-xs font-medium text-slate-700">
                Description
              </label>
              <textarea
                id="skill-desc"
                rows={2}
                maxLength={600}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Topics you can help with or questions you want to cover..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {creating ? "Publishing..." : `Publish ${postType === "OFFER" ? "Offer" : "Request"}`}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">My Skill Posts ({myPosts.length})</h2>
          {myPosts.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">You have not posted any skills yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {myPosts.map((post) => (
                <li key={post.id} className="flex items-start justify-between gap-3 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          post.postType === "OFFER"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-indigo-50 text-indigo-700"
                        }`}
                      >
                        {post.postType}
                      </span>
                      <span className="text-xs font-bold text-slate-900">{post.skillName}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {post.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {post.category} · {post.level} · {post.deliveryMode} · {post.durationMinutes}{" "}
                      min
                    </p>
                    {post.description && (
                      <p className="mt-1 text-xs text-slate-600">{post.description}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {post.status !== "CLOSED" && (
                      <button
                        type="button"
                        onClick={() => void handleTogglePostStatus(post)}
                        className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        {post.status === "OPEN" ? "Pause" : "Reopen"}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Delete ${post.skillName}`}
                      onClick={() => void handleDeletePost(post.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Availability */}
      <section className="h-fit rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-indigo-600" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">Weekly Availability (UTC)</h2>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Add recurring weekly windows so SkillSwap Clock can calculate overlapping slots with
          matches.
        </p>

        {slotError && (
          <p role="alert" className="mt-2 rounded bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
            {slotError}
          </p>
        )}

        <div className="mt-4 grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="avail-day" className="block text-[11px] font-medium text-slate-600">
              Day
            </label>
            <select
              id="avail-day"
              value={dayOfWeek}
              onChange={(e) => setDayOfWeek(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            >
              {DAY_NAMES.map((day, idx) => (
                <option key={day} value={idx}>
                  {day}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="avail-start" className="block text-[11px] font-medium text-slate-600">
              Start (hr)
            </label>
            <input
              id="avail-start"
              type="number"
              min={0}
              max={23}
              value={startHour}
              onChange={(e) => setStartHour(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="avail-end" className="block text-[11px] font-medium text-slate-600">
              End (hr)
            </label>
            <input
              id="avail-end"
              type="number"
              min={1}
              max={24}
              value={endHour}
              onChange={(e) => setEndHour(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={savingSlots}
          onClick={() => void handleAddSlot()}
          className="mt-3 w-full rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
        >
          {savingSlots ? "Saving..." : "Add Availability Window"}
        </button>

        <ul className="mt-4 space-y-2">
          {availability.length === 0 ? (
            <li className="text-xs text-slate-500">No availability slots configured.</li>
          ) : (
            availability.map((slot, idx) => (
              <li
                key={slot.id ?? `${slot.dayOfWeek}-${slot.startMinute}-${slot.endMinute}-${idx}`}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
              >
                <span className="font-medium text-slate-700 tabular-nums">
                  {DAY_NAMES[slot.dayOfWeek]} · {formatMinutesAsClock(slot.startMinute)}–
                  {formatMinutesAsClock(slot.endMinute)} UTC
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${DAY_NAMES[slot.dayOfWeek]} slot`}
                  onClick={() => void handleRemoveSlot(idx)}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))
          )}
        </ul>
      </section>
    </div>
  );
}
