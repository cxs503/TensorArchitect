import calendar
from datetime import date,timedelta
import importlib.util
from pathlib import Path
import unittest

path=Path(__file__).resolve().parents[2]/'scripts/thermal/epw-envelope-comparison.py'
spec=importlib.util.spec_from_file_location('epw_envelope_comparison',path)
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class WeatherYear(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.header=['LOCATION,Example,WI,USA,TMY3,000001,44.1,-91.0,-6,271','DESIGN CONDITIONS,0','TYPICAL/EXTREME PERIODS,0','GROUND TEMPERATURES,0',
                    'HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0','COMMENTS 1,Test','COMMENTS 2,Test','DATA PERIODS,1,1,Data,Sunday,1/1,12/31']
        cls.rows=[]
        for i in range(8760):
            d=date(2001,1,1)+timedelta(days=i//24)
            cls.rows.append(','.join(map(str,[1998 if d.month<6 else 2003,d.month,d.day,i%24+1,60,'flags',5.0,*([0]*28)])))
    def parse(self,rows,header=None,station='000001'):
        return mod.read_weather(('\n'.join((header or self.header)+rows)+'\n').encode(),station)
    def test_complete_year_keeps_source_years_and_local_hours(self):
        f,rows=self.parse(self.rows);self.assertEqual(f['sourceYears'],[1998,2003]);self.assertEqual(f['minuteField'],60)
        self.assertEqual(rows[-1][:4],(12,31,24,2003))
        for m in range(1,13):self.assertEqual(sum(v[0]==m for v in rows),24*calendar.monthrange(2001,m)[1])
    def test_missing_duplicate_or_invalid_observation_is_rejected(self):
        for bad in [self.rows[:-1],[self.rows[0],*self.rows], [self.rows[0],*self.rows[2:]],
                    [self.rows[0].replace(',5.0,',',99.9,'),*self.rows[1:]],
                    [self.rows[0].replace(',5.0,',',NaN,'),*self.rows[1:]],
                    [self.rows[0].replace(',60,',',0,'),*self.rows[1:]]]:
            with self.assertRaises(ValueError):self.parse(bad)
    def test_wrong_station_or_interval_and_project_binding_are_rejected(self):
        with self.assertRaises(ValueError):self.parse(self.rows,station='726435')
        with self.assertRaises(ValueError):self.parse(self.rows,self.header[:-1]+['DATA PERIODS,1,2,Data,Sunday,1/1,12/31'])
        with self.assertRaises(ValueError):mod.run({'format':'tensorarchitect-project-dossier','id':'a','sourceRevision':3},Path('.'),'study.json','a',2)
