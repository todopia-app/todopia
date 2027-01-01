package tools

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/platform/metno"
	"todopia/server/internal/platform/ratelimit"
)

const toolGetWeather = "get_weather"

// Weather is the forecast (platform/metno.Client); it caches by place itself.
type Weather interface {
	Forecast(ctx context.Context, lat, lon float64) (metno.Forecast, error)
}

// weatherRule is the app's own limit (api/weatherapi), the same bucket.
var weatherRule = ratelimit.Rule{Name: "weather-forecast", Burst: 30, Per: time.Minute}

// GetWeatherIn is get_weather's input.
type GetWeatherIn struct {
	Place string `json:"place,omitempty" jsonschema:"A city (Paris, or Paris, France) other than the person's own."`
	Zone  string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for the days, when the person says where they are; theirs when absent."`
}

// WeatherDay is a day's forecast.
type WeatherDay struct {
	Date   string  `json:"date"`
	Sky    string  `json:"sky" jsonschema:"clear, partly_cloudy, cloudy, fog, drizzle, rain, snow or thunder: the strongest of the day."`
	Max    float64 `json:"max_c" jsonschema:"Degrees Celsius; say them in the person's unit (get_settings, temperature_unit)."`
	Min    float64 `json:"min_c"`
	Precip float64 `json:"rain_mm"`
}

// GetWeatherOut is get_weather's answer.
type GetWeatherOut struct {
	Place    string       `json:"place"`
	Zone     string       `json:"zone"`
	ZoneNote string       `json:"zone_note,omitempty"`
	Days     []WeatherDay `json:"days" jsonschema:"Today and up to nine days after it."`
}

func addGetWeather(s *mcp.Server, t *toolset) {
	tool := readTool(toolGetWeather, "Weather",
		"The forecast for the person's city, or another one, day by day for about ten days: to plan a run or a trip around the rain. The data are MET Norway's.")
	tool.Annotations.OpenWorldHint = new(true)
	add(s, t, tool, t.getWeather)
}

var errNoWeather error = &refusal{msg: "The forecast cannot be had right now: try again later."}

func (t *toolset) getWeather(ctx context.Context, c Caller, in GetWeatherIn) (GetWeatherOut, error) {
	z, err := t.readZone(ctx, c, in.Zone)
	if err != nil {
		return GetWeatherOut{}, fmt.Errorf("%s: %w", toolGetWeather, err)
	}
	out := GetWeatherOut{Zone: z.Name, ZoneNote: z.Note, Days: []WeatherDay{}}
	var lat, lon float64
	if cleanText(in.Place) != "" {
		p, err := t.findPlace(in.Place)
		if err != nil {
			return GetWeatherOut{}, err
		}
		out.Place, lat, lon = placeText(*p), p.Lat, p.Lon
	} else {
		s, err := readPreferences(ctx, t.q, c)
		if err != nil {
			return GetWeatherOut{}, fmt.Errorf("%s: %w", toolGetWeather, err)
		}
		if s.WeatherPlace == "" {
			return GetWeatherOut{}, &refusal{msg: "todopia does not know the person's city: ask them and give place, or set weather_place with update_settings."}
		}
		out.Place, lat, lon = s.WeatherPlace, s.WeatherLat, s.WeatherLon
	}
	if t.d.Weather == nil {
		return GetWeatherOut{}, errNoWeather
	}
	if t.d.Limits != nil {
		if ok, wait := t.d.Limits.Allow(ratelimit.Check{Rule: weatherRule, Key: c.UserID.String()}); !ok {
			return GetWeatherOut{}, tooMany(wait)
		}
	}
	fc, err := t.d.Weather.Forecast(ctx, lat, lon)
	if err != nil {
		t.d.Log.WarnContext(ctx, "assistants: forecast failed", "error", err) // it names no place
		return GetWeatherOut{}, errNoWeather
	}
	tenth := func(v float64) float64 { return math.Round(v*10)/10 + 0 }
	for _, d := range metno.Days(fc.Steps, z.Loc, t.d.Now()) {
		out.Days = append(out.Days, WeatherDay{Date: d.Date, Sky: string(d.Sky), Max: tenth(d.MaxC), Min: tenth(d.MinC), Precip: tenth(d.PrecipMM)})
	}
	return out, nil
}
