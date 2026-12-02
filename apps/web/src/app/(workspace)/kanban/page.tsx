import { ProjectsRoute } from "@/components/projects-route";
export const metadata = { title: "Канбан" };
export default async function Page() {
  return <ProjectsRoute boardPicker />;
}
