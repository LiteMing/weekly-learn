import "./practice-support.css";
export default function CampusScene() {
  return (
    <figure
      className="campus-scene"
      aria-label="校园地图：上排从左到右是 library、gym、art building；下排是 dining hall、classroom building、sports field，中间隔着一条路"
    >
      <div>
        <span>library</span>
        <span>gym</span>
        <span>
          art
          <br />
          building
        </span>
      </div>
      <div className="campus-road">
        <span>road</span>
      </div>
      <div>
        <span>
          dining
          <br />
          hall
        </span>
        <span>
          classroom
          <br />
          building
        </span>
        <span>
          sports
          <br />
          field
        </span>
      </div>
      <figcaption>看地图，找位置</figcaption>
    </figure>
  );
}
