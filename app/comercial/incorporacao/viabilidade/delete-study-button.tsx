"use client";

import { useRef } from "react";
import { useFormStatus } from "react-dom";
import { deleteFeasibilityStudy } from "./actions";

function SubmitDelete() {
  const { pending } = useFormStatus();
  return <button className="feasibility-delete-confirm" disabled={pending} type="submit">{pending ? "Excluindo…" : "Confirmar exclusão"}</button>;
}

export function DeleteStudyButton({ studyId, name }: { studyId: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="feasibility-delete-button" type="button" onClick={() => dialog.current?.showModal()}>Excluir estudo</button>
    <dialog ref={dialog} className="feasibility-delete-dialog" aria-labelledby={`delete-title-${studyId}`} aria-describedby={`delete-description-${studyId}`}>
      <h2 id={`delete-title-${studyId}`}>Excluir estudo?</h2>
      <p id={`delete-description-${studyId}`}>O estudo <strong>{name}</strong> será retirado da lista e não poderá mais ser editado. O histórico da importação será preservado.</p>
      <form action={deleteFeasibilityStudy}>
        <input type="hidden" name="study_id" value={studyId} />
        <div className="feasibility-actions">
          <button className="elos-button" type="button" autoFocus onClick={() => dialog.current?.close()}>Cancelar</button>
          <SubmitDelete />
        </div>
      </form>
    </dialog>
  </>;
}
