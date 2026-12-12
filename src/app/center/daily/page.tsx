import { redirect } from "next/navigation";

/** The report became weekly; old links land on the weekly sheet. */
export default function DailyMoved() { redirect("/center/weekly"); }
