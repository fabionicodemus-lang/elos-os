"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { approveAndConvertFeasibilityStudy } from "./actions";

export type ApprovalProject = { id: string; name: string; code: string | null; unavailable: string | null };

function ApprovalButton({ destination }: { destination: string }) {
  const { pending } = useFormStatus();
  return <button className="feasibility-primary" type="submit" disabled={pending || !destination}>
    {pending ? "Aprovando…" : destination === "new" ? "Aprovar e criar empreendimento" : destination ? "Aprovar e vincular à obra" : "Aprovar estudo"}
  </button>;
}

export function FeasibilityApprovalForm({ studyId, updatedAt, projects }: {
  studyId: string; updatedAt: string; projects: ApprovalProject[];
}) {
  const [destination, setDestination] = useState("");
  return <form action={approveAndConvertFeasibilityStudy} className="feasibility-approval-form">
    <input type="hidden" name="study_id" value={studyId} />
    <input type="hidden" name="updated_at" value={updatedAt} />
    <label className="feasibility-approval-field"><span>Destino do estudo aprovado</span>
      <select name="project_destination" required value={destination} onChange={(event) => setDestination(event.target.value)}>
        <option value="" disabled>Selecione uma obra ou crie uma nova</option>
        <optgroup label="Obras existentes">
          {projects.map((project) => <option key={project.id} value={project.id} disabled={Boolean(project.unavailable)}>
            {project.name}{project.code ? ` · ${project.code}` : ""}{project.unavailable ? ` — ${project.unavailable}` : ""}
          </option>)}
        </optgroup>
        <option value="new">Criar novo empreendimento em Planejamento</option>
      </select>
    </label>
    {destination ? <p role="status">{destination === "new"
      ? "Será criada uma nova obra com os dados deste estudo."
      : "O estudo será a base econômica da obra selecionada. O cadastro, as vendas, os recebíveis e os demais registros dessa obra serão preservados."}</p> : null}
    <div className="feasibility-actions"><ApprovalButton destination={destination} /></div>
  </form>;
}
