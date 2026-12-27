import { LuDatabase, LuInfo, LuSigma, LuUsers } from "react-icons/lu";
import { getData } from "../state/analysis.js";

const BUILDERS = ["MUHAMMAD FITRI", "Norhamizah", "Nur Farhana"];

const ANALYSES = [
  [
    "Network analysis (shortest and fastest route)",
    "Which road path is shortest, or quickest, from a facility to an incident?",
    "Dijkstra's algorithm (binary heap) on a routable graph built from the OpenStreetMap roads, with one-way and access rules.",
  ],
  [
    "Closest facility analysis",
    "Which emergency facilities can reach a clicked place first?",
    "Drive time from every facility to the place on the current network; the nearest of each kind is listed and signalled.",
  ],
  [
    "Service area analysis",
    "Which roads can each facility reach within 1, 3, 5 or 10 km?",
    "Multi-source network search from the facilities, cut at the chosen network distance.",
  ],
  [
    "Accessibility and service-gap analysis",
    "Where is emergency access good, poor or lost?",
    "Road length classed as within the threshold, beyond it, disconnected by a disruption, or without data.",
  ],
  [
    "Road disruption scenario simulation and impact analysis",
    "What changes when roads are closed, restricted or slowed?",
    "Closures and speed reductions by segment, point radius, drawn area or road name; the network is compared before and after.",
  ],
  [
    "Alternative route analysis",
    "Is there another way round a closed road?",
    "Penalty method: a second route is accepted when it overlaps the first by at most 60% and is at most twice as long.",
  ],
  [
    "Travel time (ETA) modelling",
    "How long does the drive take?",
    "OpenStreetMap speed limits or stated speed assumptions per road class; live TomTom speeds on matched roads when available.",
  ],
  [
    "Network connectivity analysis",
    "Which places are cut off?",
    "Connected components of the road graph before and after the disruption.",
  ],
  [
    "Population and density statistics",
    "How many people does the study area hold?",
    "District population total divided by the measured area of the study boundary (not mapped by location).",
  ],
  [
    "Live traffic map matching",
    "Which road does a TomTom incident lie on?",
    "Incidents and speed samples are matched to the nearest OpenStreetMap road within 20 m.",
  ],
];

export function AboutSection() {
  let t = getData()?.facilities.length ?? 13;
  let e = [
    [
      "Road network",
      "roadnetworkkulai.kml: 17,260 road lines with OpenStreetMap tags (name, class, one-way, speed limit, access).",
      "OpenStreetMap contributors, exported with the Overpass API (overpass-turbo); data of 17 November 2026; ODbL licence.",
    ],
    [
      "Emergency facilities",
      `EMERGENCY SERVICE.kml: ${t} facilities (police stations, hospital, health clinics, fire and rescue stations, civil defence).`,
      "Google My Maps export prepared for this project; the file has no survey date.",
    ],
    [
      "Population",
      "population_kulai_overall.csv: 354.2 thousand people in Kulai District on 1 January 2026.",
      "Department of Statistics Malaysia (DOSM) through OpenDOSM; CC BY 4.0.",
    ],
    [
      "District boundary",
      "kulai_boundary.json: the study area, about 757.5 km².",
      "Historical GADM-derived district data (2017 public conversion); approximate, not an official boundary.",
    ],
    [
      "Live traffic",
      "Incidents, road speeds, traffic tiles and traffic-aware routes, when the dashboard server is running.",
      "TomTom Traffic and Routing APIs (commercial service); © TomTom.",
    ],
    [
      "Other traffic sources",
      "Road closure records and historical traffic incidents, shown as reported or historical.",
      "Lembaga Lebuhraya Malaysia (LLM) ArcGIS feature layer (records unverified); a public historical incident dataset on GitHub (snapshot of 15 August 2026).",
    ],
    [
      "Basemaps and search",
      "Satellite imagery, street map tiles and place search.",
      "Esri World Imagery (Esri, Maxar, Earthstar Geographics); OpenStreetMap tiles; OpenStreetMap Nominatim.",
    ],
    ["Locator map", "Outline of Malaysia in the corner map.", "Natural Earth (public domain)."],
  ];
  return (
    <>
      <div className="card about-card" id="about-builders">
        <div className="card-title">
          <LuUsers size={16} />
          Built by
        </div>
        <div className="about-team">
          {BUILDERS.map((a) => (
            <div key={a} className="about-member">
              <div className="am-name">{a}</div>
              <div className="am-role">Third-year student, Spatial Analysis and Modelling</div>
            </div>
          ))}
        </div>
        <dl className="about-facts">
          <dt>Built in</dt>
          <dd>Johor Bahru, Johor, Malaysia</dd>
          <dt>Study area</dt>
          <dd>Kulai District, Johor, Malaysia</dd>
          <dt>Purpose</dt>
          <dd>
            A Web GIS for simulating road disruptions and measuring their effect on access to emergency
            services, for planning, research and teaching.
          </dd>
        </dl>
      </div>
      <div className="card" id="about-analyses">
        <div className="card-title">
          <LuSigma size={16} />
          Types of analysis used
        </div>
        <div className="about-list" role="list">
          {ANALYSES.map(([a, r, i]) => (
            <div key={a} className="about-item" role="listitem">
              <div className="ai-name">{a}</div>
              <div className="ai-q">{r}</div>
              <div className="ai-m">{i}</div>
            </div>
          ))}
        </div>
        <div className="note">
          Distances and areas are measured in UTM zone 48N (EPSG:32648); coordinates are stored in WGS 84
          (EPSG:4326).
        </div>
      </div>
      <div className="card" id="about-data">
        <div className="card-title">
          <LuDatabase size={16} />
          Data used and sources
        </div>
        <div className="about-list" role="list">
          {e.map(([a, r, i]) => (
            <div key={a} className="about-item" role="listitem">
              <div className="ai-name">{a}</div>
              <div className="ai-q">{r}</div>
              <div className="ai-m">
                <span className="ai-k">Source</span>
                {i}
              </div>
            </div>
          ))}
        </div>
        <div className="note">
          <LuInfo size={12} /> No facility, road condition, population figure or traffic record is made up:
          where a source is missing, the dashboard says so.
        </div>
      </div>
    </>
  );
}
