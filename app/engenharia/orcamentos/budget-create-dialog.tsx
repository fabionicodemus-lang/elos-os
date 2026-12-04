import Link from 'next/link';
// Manual creation and documents use the same native form.
export function BudgetCreateDialog(){
  return <Link className="elos-button budget-primary-button" href="/engenharia/orcamentos/nova">+ Nova revisão</Link>;
}
