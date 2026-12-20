import { fireEvent, render, screen, within } from "@testing-library/react";
import App from "./App";
jest.mock("idb-keyval", () => ({get: async () => null}));
import Rehearsal, { stats } from "./components/Rehearsal";

test("rehearsal statistics and between-beat cues", () => {
  const events = [0,500,1000].map(time => ({ time, intensity: .5, bpm:120 }));
  expect(stats(events)).toEqual({cv:0, variability:0});
  expect(stats([])).toEqual({cv:null,variability:null});
  render(<Rehearsal events={events} target={120} duration={1200}
    cues={[{time:100,name:"Brass"},{time:400,name:""}]}/>);
  expect(screen.getByText("0.3 s")).toBeInTheDocument();
});
import Podium, { matchPoint } from "./components/Podium";

test("drag a section onto the podium and reposition it", () => {
  const setMarks = jest.fn();
  render(<Podium photo="podium.jpg" marks={{1:{x:.1,y:.2,aim:{x:.3,y:.4}}}}
    sections={[{id:1,name:"Strings",enabled:true}]} setMarks={setMarks}/>);
  const photo = screen.getByAltText("Orchestra from the podium");
  photo.parentNode.getBoundingClientRect = () => ({left:0,top:100,width:400,height:200});
  for (const element of screen.getAllByText(/Strings/)) {
    element.setPointerCapture = jest.fn();
    for (const type of ["pointerdown","pointermove","pointerup"]) {
      const event = new MouseEvent(type,{bubbles:true,clientX:100,clientY:type==="pointerdown"?50:200});
      Object.assign(event,{pointerId:1,isPrimary:true});
      fireEvent(element,event);
    }
  }
  expect(setMarks).toHaveBeenCalledTimes(2);
  expect(setMarks.mock.calls[1][0]({1:{aim:{}}})).toEqual({1:{x:.25,y:.5}});
});

test("photo calibration rejects ambiguous, absent and distant targets", () => {
  const marks = {1:{aim:{x:.2,y:.4}},2:{aim:{x:.4,y:.4}}};
  const sections = [1,2].map(id => ({id,enabled:true}));
  const match = x => matchPoint({x,y:.4},marks,sections);
  expect(match(.21)).toBe(1);
  expect(match(.3)).toBeNull();
  expect(match(.9)).toBeNull();
  sections[0].enabled = false;
  expect(match(.2)).toBeNull();
});

test("renders the full-page conducting workspace", () => {
  render(<App />);
  expect(screen.getByLabelText("Orchestra section cueing area")).toBeInTheDocument();
  expect(screen.getAllByText("Strings").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Woodwinds").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: /start camera/i })).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Live" }));
  expect(screen.getByRole("heading", { name: "Live orchestra" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /play orchestra/i })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start rehearsal" })).toBeDisabled();
  expect(screen.getByLabelText("Add podium photo")).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Virtual" }));
  expect(screen.getByRole("button", { name: /play orchestra/i })).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Setup" }));
  expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /connect wrist sensor/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Research" }));
  expect(screen.getByRole("button", { name: /record trial/i })).toBeInTheDocument();
});
