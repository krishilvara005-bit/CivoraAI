import { useOutletContext } from 'react-router-dom';
import DrawingReading from '../components/DrawingReading.jsx';
import PlanPreview from '../components/PlanPreview.jsx';
import { Field, NeedPlan, Notes, PageHead, ResultTable, Select } from '../components/ui.jsx';
import { FLOORS } from './Structure.jsx';

export default function Cost() {
  const { project, draft, update, analysis, sources, reading, reread, fieldErrors: e } = useOutletContext();
  const from = (k) => sources.fields[k];
  if (!project.plan) return <NeedPlan title="Cost Estimation Analyzer" project={project} />;
  const c = analysis.cost;
  return (
    <div className="wrap">
      <PageHead title="Cost Estimation Analyzer" project={project} />
      <div className="grid2">
        <div className="card"><h3>Plan</h3><PlanPreview project={project} /><DrawingReading reading={reading} onReread={reread} /></div>
        <div className="card">
          <h3>Cost inputs</h3>
          <Field label="Floors" error={e.floors} from={from('floors')}><Select value={draft.floors} onChange={(v) => update({ floors: v })} options={FLOORS} /></Field>
          <Field label="Plan area per floor (sq ft)" error={e.area} from={from('area')}>
            <input type="number" min="1" value={draft.area ?? ''} onChange={(ev) => update({ area: ev.target.value })} />
          </Field>
          <Field label="Construction rate (₹ per sq ft)" error={e.rate}>
            <input type="number" min="1" value={draft.rate ?? ''} onChange={(ev) => update({ rate: ev.target.value })} />
          </Field>
          <Field label="Allow for uncertainty" error={e.range}>
            <Select value={draft.range} onChange={(v) => update({ range: v })} options={[10, 15, 20].map((n) => [String(n), `Plus or minus ${n}%`])} />
          </Field>
          <p className="note">CIVORA AI does not assume a rate. Floors and area are read from your drawing and shared with the Structure analyzer.</p>
        </div>
      </div>
      <div className="card"><h3>Cost estimate</h3><ResultTable items={c.items} /><Notes notes={c.notes} /></div>
    </div>
  );
}
