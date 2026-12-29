import { Navigate } from "react-router-dom";

import Loader from "@/components/loader";
import { listItemsPath } from "../lists/common/writable-lists";
import { useLists } from "../lists/common/use-lists";
import { useOwnSessions } from "../shopping/use-shopping";

/**
 * The landing page: the trip when the user is shopping, otherwise adding
 * items to the first writable list, as the navbar's quick action does.
 */
export default function HomePage() {
  const lists = useLists();
  const sessions = useOwnSessions();

  // Offline with nothing kept the sessions query pauses: no trip to resume.
  if (sessions.data === undefined && sessions.fetchStatus === "fetching") {
    return <Loader />;
  }
  if ((sessions.data ?? []).length > 0) {
    return <Navigate to="/shopping/trip" replace />;
  }

  if (lists.isPending && lists.fetchStatus === "fetching") return <Loader />;
  return <Navigate to={listItemsPath(lists.data)} replace />;
}
