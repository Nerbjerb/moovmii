import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "@/components/ErrorBoundary";
import Kiosk from "@/pages/Kiosk";
import Settings from "@/pages/Settings";
import ClockSettings from "@/pages/ClockSettings";
import WeatherSettings from "@/pages/WeatherSettings";
import OtherSettings from "@/pages/OtherSettings";
import SettingsMenu from "@/pages/SettingsMenu";
import WiFiSetup from "@/pages/WiFiSetup";
import TrainSettings from "@/pages/TrainSettings";
import TrainAlertSettings from "@/pages/TrainAlertSettings";
import TrainCommuteSettings from "@/pages/TrainCommuteSettings";
import BusSettings from "@/pages/BusSettings";
import FerrySettings from "@/pages/FerrySettings";
import DrivingSettings from "@/pages/DrivingSettings";
import CitibikeSettings from "@/pages/CitibikeSettings";
import CitibikePreferences from "@/pages/CitibikePreferences";
import Onboarding from "@/pages/Onboarding";
import PairDevice from "@/pages/PairDevice";
import Pair from "@/pages/Pair";
import Setup from "@/pages/Setup";
import TabletSetup, { TabletAddItem } from "@/pages/TabletSetup";
import Edit from "@/pages/Edit";
import DisplayItems from "@/pages/DisplayItems";
import TilesPreview from "@/pages/TilesPreview";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Kiosk} />
      <Route path="/settings" component={Settings} />
      <Route path="/clock-settings" component={ClockSettings} />
      <Route path="/weather-settings" component={WeatherSettings} />
      <Route path="/other-settings" component={OtherSettings} />
      <Route path="/settings-menu" component={SettingsMenu} />
      <Route path="/wifi" component={WiFiSetup} />
      <Route path="/train-settings" component={TrainSettings} />
      <Route path="/train-alert-settings" component={TrainAlertSettings} />
      <Route path="/train-commute-settings" component={TrainCommuteSettings} />
      <Route path="/bus-settings" component={BusSettings} />
      <Route path="/ferry-settings" component={FerrySettings} />
      <Route path="/driving-settings" component={DrivingSettings} />
      <Route path="/citibike-settings" component={CitibikeSettings} />
      <Route path="/citibike-preferences" component={CitibikePreferences} />
      <Route path="/onboarding" component={Onboarding} />
      <Route path="/pair-device" component={PairDevice} />
      <Route path="/pair" component={Pair} />
      <Route path="/setup/:id" component={Setup} />
      <Route path="/setup-here" component={TabletSetup} />
      <Route path="/add-item" component={TabletAddItem} />
      <Route path="/edit" component={Edit} />
      <Route path="/display-items" component={DisplayItems} />
      <Route path="/tiles-preview" component={TilesPreview} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <ErrorBoundary>
          <Router />
        </ErrorBoundary>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
