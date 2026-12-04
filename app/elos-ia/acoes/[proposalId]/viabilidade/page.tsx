import {redirect} from 'next/navigation';
export default async function LegacyFeasibilityReview({params}:{params:Promise<{proposalId:string}>}){
 const {proposalId}=await params;
 redirect(`/comercial/incorporacao/viabilidade/novo?proposta_ia=${encodeURIComponent(proposalId)}`);
}
