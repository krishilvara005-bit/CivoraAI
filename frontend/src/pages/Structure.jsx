import { useOutletContext } from 'react-router-dom';
import DrawingReading from '../components/DrawingReading.jsx';
import PlanPreview from '../components/PlanPreview.jsx';
import { Field, NeedPlan, Notes, PageHead, ResultTable, Select } from '../components/ui.jsx';

export const FLOORS = ['G', ...Array.from({ length: 9 }, (_, i) => `G+${i + 1}`)].map((f) => [f, f === 'G' ? 'Ground only' : f]);

export default function Structure() {
  const { project, draft, update, analysis, sources, reading, reread, fieldErrors: e } = useOutletContext();
  const from = (k) => sources.fields[k];
  if (!project.plan) return <NeedPlan title="Structure Plan Analyzer" project={project} />;
  const s = analysis.structure;
  return (
    <div className="wrap">
      <PageHead title="Structure Plan Analyzer" project={project} />
      <div className="grid2">
        <div className="card"><h3>Plan</h3><PlanPreview project={project} /><DrawingReading reading={reading} onReread={reread} /></div>
        <div className="card">
          <h3>Building details</h3>
          <Field label="Floors" error={e.floors} from={from('floors')}><Select value={draft.floors} onChange={(v) => update({ floors: v })} options={FLOORS} /></Field>
          <Field label="Plan area per floor (sq ft)" error={e.area} from={from('area')}>
            <input type="number" min="1" value={draft.area ?? ''} onChange={(ev) => update({ area: ev.target.value })} />
          </Field>
        </div>
      </div>
      <div className="card"><h3>Preliminary review</h3><ResultTable items={s.items} /><Notes notes={s.notes} /></div>
    </div>
  );
}
