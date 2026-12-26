/** Large cities: state, city, latitude, longitude and an optional time zone. */
type City = [state: string, city: string, latitude: number, longitude: number, timeZone?: string];

const INDIA: City[] = [
  ['Andhra Pradesh', 'Visakhapatnam', 17.69, 83.22],
  ['Assam', 'Guwahati', 26.14, 91.74],
  ['Bihar', 'Patna', 25.59, 85.14],
  ['Chandigarh', 'Chandigarh', 30.73, 76.78],
  ['Delhi', 'New Delhi', 28.61, 77.21],
  ['Gujarat', 'Ahmedabad', 23.02, 72.57],
  ['Gujarat', 'Surat', 21.17, 72.83],
  ['Haryana', 'Gurugram', 28.46, 77.03],
  ['Karnataka', 'Bengaluru', 12.97, 77.59],
  ['Karnataka', 'Mysuru', 12.3, 76.64],
  ['Kerala', 'Kochi', 9.93, 76.27],
  ['Kerala', 'Thiruvananthapuram', 8.52, 76.94],
  ['Madhya Pradesh', 'Bhopal', 23.26, 77.41],
  ['Madhya Pradesh', 'Indore', 22.72, 75.86],
  ['Maharashtra', 'Mumbai', 19.08, 72.88],
  ['Maharashtra', 'Nagpur', 21.15, 79.09],
  ['Maharashtra', 'Pune', 18.52, 73.86],
  ['Maharashtra', 'Thane', 19.22, 72.98],
  ['Odisha', 'Bhubaneswar', 20.3, 85.82],
  ['Punjab', 'Ludhiana', 30.9, 75.86],
  ['Rajasthan', 'Jaipur', 26.91, 75.79],
  ['Tamil Nadu', 'Chennai', 13.08, 80.27],
  ['Tamil Nadu', 'Coimbatore', 11.02, 76.96],
  ['Telangana', 'Hyderabad', 17.39, 78.49],
  ['Uttar Pradesh', 'Lucknow', 26.85, 80.95],
  ['Uttar Pradesh', 'Noida', 28.54, 77.39],
  ['West Bengal', 'Kolkata', 22.57, 88.36],
];

const CENTRAL = 'America/Chicago';
const MOUNTAIN = 'America/Denver';
const PACIFIC = 'America/Los_Angeles';
const USA: City[] = [
  ['Arizona', 'Phoenix', 33.45, -112.07, 'America/Phoenix'],
  ['California', 'Los Angeles', 34.05, -118.24, PACIFIC],
  ['California', 'San Diego', 32.72, -117.16, PACIFIC],
  ['California', 'San Francisco', 37.77, -122.42, PACIFIC],
  ['California', 'San Jose', 37.34, -121.89, PACIFIC],
  ['Colorado', 'Denver', 39.74, -104.99, MOUNTAIN],
  ['District of Columbia', 'Washington', 38.91, -77.04],
  ['Florida', 'Miami', 25.76, -80.19],
  ['Florida', 'Orlando', 28.54, -81.38],
  ['Georgia', 'Atlanta', 33.75, -84.39],
  ['Illinois', 'Chicago', 41.88, -87.63, CENTRAL],
  ['Massachusetts', 'Boston', 42.36, -71.06],
  ['Michigan', 'Detroit', 42.33, -83.05, 'America/Detroit'],
  ['Minnesota', 'Minneapolis', 44.98, -93.27, CENTRAL],
  ['Nevada', 'Las Vegas', 36.17, -115.14, PACIFIC],
  ['New York', 'New York', 40.71, -74.01],
  ['North Carolina', 'Charlotte', 35.23, -80.84],
  ['Oregon', 'Portland', 45.52, -122.68, PACIFIC],
  ['Pennsylvania', 'Philadelphia', 39.95, -75.17],
  ['Tennessee', 'Nashville', 36.16, -86.78, CENTRAL],
  ['Texas', 'Austin', 30.27, -97.74, CENTRAL],
  ['Texas', 'Dallas', 32.78, -96.8, CENTRAL],
  ['Texas', 'Houston', 29.76, -95.37, CENTRAL],
  ['Utah', 'Salt Lake City', 40.76, -111.89, MOUNTAIN],
  ['Washington', 'Seattle', 47.61, -122.33, PACIFIC],
];

const rows = (countryCode: string, zone: string, cities: City[]) =>
  cities.map(([state, city, latitude, longitude, timeZone = zone]) => ({
    countryCode,
    state,
    city,
    latitude,
    longitude,
    timeZone,
  }));

export const seedPlaces = [
  ...rows('IN', 'Asia/Kolkata', INDIA),
  ...rows('US', 'America/New_York', USA),
];
