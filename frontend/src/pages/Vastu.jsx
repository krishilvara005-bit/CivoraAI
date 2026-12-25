import { useOutletContext } from 'react-router-dom';
import DrawingReading from '../components/DrawingReading.jsx';
import PlanPreview from '../components/PlanPreview.jsx';
import { Field, NeedPlan, Notes, PageHead, Select, statusClass } from '../components/ui.jsx';

const NORTH = [['top', 'Top of the drawing'], ['right', 'Right side'], ['bottom', 'Bottom of the drawing'], ['left', 'Left side']];

// Draw the 3x3 zones over the ground-floor plan only, when the reader located it on the sheet.
function gridBox(reading, project) {
  const b = reading?.ground_box;
  if (!b || !['png', 'jpg', 'jpeg'].includes(project.plan.ext)) return undefined;
  const pct = (n) => `${(n * 100).toFixed(2)}%`;
  return { inset: 'auto', left: pct(b[0]), top: pct(b[1]), width: pct(b[2] - b[0]), height: pct(b[3] - b[1]) };
}

export default function Vastu() {
  const { project, draft, update, analysis, reading, reread, fieldErrors: e } = useOutletContext();
  if (!project.plan) return <NeedPlan title="Vastu Plan Analyzer" project={project} />;
  const v = analysis.vastu;
  return (
    <div className="wrap">
      <PageHead title="Vastu Plan Analyzer" project={project} />
      <div className="grid2">
        <div className="card">
          <h3>Plan with directional zones</h3>
          <PlanPreview project={project}>
            <div className="zg" aria-hidden="true" style={gridBox(reading, project)}>
              {v.grid.map((cell, i) => (
                <div key={i}>{cell.label}{cell.rooms.length > 0 && <small>{cell.rooms.join(', ')}</small>}</div>
              ))}
            </div>
          </PlanPreview>
          <Field label="North points toward the" error={e.north}>
            <Select value={draft.north} onChange={(x) => update({ north: x })} options={NORTH} />
          </Field>
          {!draft.north && <p className="note">Confirm north and the room zones are filled in from where each room is drawn.</p>}
          <DrawingReading reading={reading} onReread={reread} />
        </div>
        <div className="card">
          <h3>Room placement</h3>
          {v.awaiting_north && (
            <div className="rd" role="status">
              <b>Your drawing was read. One step left.</b>
              <p>Rooms were found on the drawing. Choose where north points (see the north arrow on your drawing) and each room's zone fills in by itself.</p>
              <Field label="North points toward the" error={e.north}>
                <Select value={draft.north} onChange={(x) => update({ north: x })} options={NORTH} />
              </Field>
            </div>
          )}
          <table>
            <tbody>
              {v.rows.map((r) => (
                <tr key={r.room}>
                  <td>
                    {r.room}
                    <Select aria-label={`${r.room} zone`} value={draft.rooms?.[r.room]} onChange={(z) => update({ rooms: { [r.room]: z } })} options={v.zones.map((z) => [z, z])} />
                  </td>
                  <td className={statusClass(r.verdict)}>{r.display}{r.source === 'drawing' && <span className="src">from drawing</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {e.rooms && <p className="ferr" role="alert">{e.rooms}</p>}
          {v.evaluated > 0 && (
            <>
              <p className="score" style={{ marginTop: 14 }}>{v.matched} of {v.evaluated}</p>
              <p className="mut">checked rooms match the rule</p>
            </>
          )}
          <Notes notes={v.notes} />
        </div>
      </div>
    </div>
  );
}
