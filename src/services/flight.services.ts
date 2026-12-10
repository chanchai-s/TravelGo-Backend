import axios from 'axios'; 

export interface FlightLocation{
    id: string;
    name: string; 
    code: string;
    country: string; 
    type: string; 
}

export interface FlightResponse {
    status: boolean;
    message :string; 
    data : FlightLocation[]
}

export async function searchDestination(query: string) {
  const apiKey = process.env.RAPIDAPI_KEY;
  const apiHost = process.env.RAPIDAPI_HOST ?? "booking-com15.p.rapidapi.com";

  if (!apiKey) {
    throw new Error("ยังไม่ได้ตั้งค่า RAPIDAPI_KEY ใน environment");
  }

  const options = {
    method: 'GET',
    url: `https://${apiHost}/api/v1/flights/searchDestination`,
    params: { query: query },
    headers: {
      'x-rapidapi-key': apiKey,
      'x-rapidapi-host': apiHost
    }
  };

  try {
    const response = await axios.request(options);
    return response.data;
  } catch (error: any) {
    console.error('Error fetching data:', error.response?.data || error.message);
    throw error;
  }
}
