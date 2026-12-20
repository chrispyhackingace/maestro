import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { get, set } from "idb-keyval";
import { heicTo } from "heic-to";
import Podium from "./Podium";

jest.mock("idb-keyval", () => ({get:jest.fn(), set:jest.fn(), del:jest.fn()}));
jest.mock("heic-to", () => ({heicTo:jest.fn()}));

test("HEIC upload and setup restoration across mounts", async () => {
  const image = new Blob(["jpeg"], {type:"image/jpeg"});
  const marks = {1:{x:.2,y:.5,aim:{x:.3,y:.6}}};
  const sections = [{id:1,enabled:true,name:"Strings"},{id:2,enabled:false,name:"Brass"}];
  const props = {marks,sections,setSections:jest.fn(),setPending:jest.fn(),setMarks:jest.fn(),setPhoto:jest.fn()};
  get.mockResolvedValue(null);
  heicTo.mockResolvedValue(image);
  global.fetch = jest.fn(async () => ({blob:async () => image}));
  URL.createObjectURL = jest.fn(() => "blob:local");
  URL.revokeObjectURL = jest.fn();
  Image.prototype.decode = jest.fn(async () => {});
  const view = render(<Podium {...props}/>);
  const file = new File(["sample"],"IMG_1234.HEIC");
  fireEvent.change(screen.getByLabelText("Add podium photo"),{target:{files:[file]}});
  await waitFor(() => expect(props.setPhoto).toHaveBeenCalledWith("blob:local"));
  expect(heicTo).toHaveBeenCalledWith(expect.objectContaining({blob:file,type:"image/jpeg"}));
  view.rerender(<Podium {...props} photo="blob:local"/>);
  fireEvent.click(screen.getByText("Save setup"));
  await screen.findByText("Update saved setup");
  expect(set.mock.calls[0][1]).toEqual({image,marks,enabled:[1]});
  view.unmount();
  get.mockResolvedValue(set.mock.calls[0][1]);
  render(<Podium {...props} marks={{}}/>);
  fireEvent.click(await screen.findByText("Load setup"));
  await waitFor(() => expect(props.setMarks).toHaveBeenLastCalledWith(marks));
  expect(props.setSections.mock.calls[0][0](sections.map(s => ({...s,enabled:true})))).toEqual(sections);
});
