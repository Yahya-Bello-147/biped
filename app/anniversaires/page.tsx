import { redirect } from "next/navigation";

// Ancienne adresse : les anniversaires sont un des 3 compteurs de « Cette semaine ».
export default function Anniversaires() {
  redirect("/?liste=anniv");
}
