import { useMemo, useReducer } from "react";
import type { MediaItem, OvernightSpot } from "../api";
import type { EntityDetailsModalState } from "../modals/EntityDetailsModal";
import type { PlaceModalState } from "../modals/PlaceModal";
import type { TripModalState } from "../modals/TripModal";

// At most one of these is open; each covers the screen with a backdrop.
export type Modal =
  | { kind: "none" }
  | { kind: "details"; state: NonNullable<EntityDetailsModalState> }
  | { kind: "place"; state: NonNullable<PlaceModalState> }
  | { kind: "trip"; state: NonNullable<TripModalState> }
  | { kind: "overnightSpot"; spot: OvernightSpot }
  | { kind: "dateRange" };

// The gallery stacks on top of whichever modal opened it, so it has its own slot.
export type Gallery = { media: MediaItem[]; idx: number } | null;

export type ModalState = { modal: Modal; gallery: Gallery };

export type ModalAction =
  | { type: "open"; modal: Modal }
  | { type: "close"; kind: Modal["kind"] }
  | { type: "openGallery"; media: MediaItem[]; idx: number }
  | { type: "closeGallery" };

const NONE: Modal = { kind: "none" };
const INITIAL: ModalState = { modal: NONE, gallery: null };

export function modalReducer(
  state: ModalState,
  action: ModalAction,
): ModalState {
  switch (action.type) {
    case "open":
      return { ...state, modal: action.modal };
    case "close":
      // Only close the named modal: e.g. a background map click closes
      // "details" but must not close a place modal it just opened.
      return state.modal.kind === action.kind
        ? { ...state, modal: NONE }
        : state;
    case "openGallery":
      return { ...state, gallery: { media: action.media, idx: action.idx } };
    case "closeGallery":
      return { ...state, gallery: null };
  }
}

export function useModalState() {
  const [state, dispatch] = useReducer(modalReducer, INITIAL);
  const actions = useMemo(
    () => ({
      open: (modal: Modal) => dispatch({ type: "open", modal }),
      close: (kind: Modal["kind"]) => dispatch({ type: "close", kind }),
      openGallery: (media: MediaItem[], idx: number) =>
        dispatch({ type: "openGallery", media, idx }),
      closeGallery: () => dispatch({ type: "closeGallery" }),
    }),
    [],
  );
  return { ...state, ...actions };
}
